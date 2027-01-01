import { DEFAULT_CAMERA_FAR_CLIP, DEFAULT_CAMERA_NEAR_CLIP } from "@haptic/core";
import { VIEW_BLEND_CAMERA_NAME } from "./view-blend";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import type { Light } from "@babylonjs/core/Lights/light";
import { Quaternion, Vector3, type Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { sceneShadowController } from "./shadow-controller";
import { isAuthoredLightEnabled, setAuthoredLightEnabled, setAuthoredLightOrder, setLightHidden } from "./light-policy";
import { playSlotOrder } from "./play-slot-order";
import {
  AUTHORED_CAMERA_PREFIX,
  AUTHORED_LIGHT_PREFIX,
  applyAuthoredCameraProperties,
  applyAuthoredLightProperties,
  createPlayLight,
  scenePixelMatchedLens,
  updateAuthoredCameraTransform,
  updateAuthoredLightTransform,
  type AuthoredLightProperties,
} from "./scene-illumination";
import { snapToPixelGrid } from "./pixel-perfect";
import type {
  AssignMeshPart,
  PlayVisualTargets,
  SnapshotSceneBinding,
} from "./snapshot-binding";
import { markPlayHelperVisual } from "./snapshot-visibility";
import { setUnfittedCameraPlanes } from "./ortho-depth-fit";

export type ComponentIllumination = {
  mesh: Mesh;
  componentId?: string;
  light?: Light;
  camera?: Camera;
  lightProperties?: AuthoredLightProperties;
};
const componentIllumination = new WeakMap<Mesh, ComponentIllumination>();
const actorIllumination = new WeakMap<Mesh, ComponentIllumination[]>();

export function componentIlluminationOf(mesh: Mesh): ComponentIllumination | undefined {
  return componentIllumination.get(mesh);
}

/** Helpers whose meshes drive a light or camera, on a slot's visual root. */
export function actorIlluminationOf(root: Mesh): readonly ComponentIllumination[] | undefined {
  return actorIllumination.get(root);
}

export function hasActorIllumination(root: Mesh): boolean {
  return actorIllumination.has(root);
}

export function setActorIllumination(root: Mesh, helpers: ComponentIllumination[]): void {
  actorIllumination.set(root, helpers);
}

export const PLAY_FREE_CAM_NAME = "playFreeCam";

/** The possessed slot's camera: its chosen Camera component's while it has one, else its first. */
export function possessedCameraOf(binding: SnapshotSceneBinding): Camera | undefined {
  const slotId = binding.possessedCameraSlotId, componentId = binding.possessedCameraComponentId;
  if (slotId === null) return undefined;
  const root = componentId === undefined ? undefined : binding.meshes.get(slotId);
  const chosen = root && actorIllumination.get(root)?.find((helper) => helper.camera && helper.componentId === componentId)?.camera;
  return chosen ?? binding.cameras.get(slotId);
}

/**
 * The game listener/camera, independent of a viewport-owned free camera: the
 * possessed camera slot's camera, else the main Scene's Layer Camera
 * (else the viewport's default camera); only a camera of `scene` itself, so a
 * Scene Layer's scene never takes the world's.
 */
export function resolvePlayGameCamera(scene: Scene, binding: SnapshotSceneBinding): Camera | null {
  const own = (camera: Camera | null | undefined) => camera && !camera.isDisposed() && camera.getScene() === scene ? camera : null;
  return own(possessedCameraOf(binding)) ?? own(binding.layerCamera) ?? scene.getCameraByName("camera");
}

export function refreshPlayActiveCamera(
  scene: Scene,
  binding: SnapshotSceneBinding,
): void {
  // The free camera keeps the view, and a view blend hands it over itself when it ends.
  const active = scene.activeCamera?.name;
  if (active === PLAY_FREE_CAM_NAME || active === VIEW_BLEND_CAMERA_NAME) return;
  const camera = resolvePlayGameCamera(scene, binding);
  if (camera) scene.activeCamera = camera;
}

export function applyPlayShadows(scene: Scene): void {
  const shadows = sceneShadowController(scene);
  shadows.sync();
}

/**
 * Applies a property change to an existing Play light (an in-place `assignMesh`, which a script's property write
 * re-sends whole). It asks for an admission sync (`requestSync`, coalesced) only when something shadow admission reads
 * of the light changed (`planShadowAdmission`: its Cast Shadows request, Shadow Priority, enabled state, whether it
 * lights at all and its range). Colour and intensity cost no shadow work: a moved, re-ranged or re-angled light reaches
 * its map through the frame's own walk (`refreshShadowMaps` compares each map's light state), and the frame's own
 * admission runs before every render whatever changed.
 */
export function applyPlayLightProperties(light: Light, properties: AuthoredLightProperties): void {
  const shadows = sceneShadowController(light.getScene());
  const requested = shadows.requestsShadow(light), priority = shadows.shadowPriority(light);
  const authored = isAuthoredLightEnabled(light), enabled = light.isEnabled(), lights = light.intensity > 0;
  const range = (light as { range?: number }).range;
  applyAuthoredLightProperties(light, properties);
  if (requested !== shadows.requestsShadow(light) || priority !== shadows.shadowPriority(light) ||
    authored !== isAuthoredLightEnabled(light) || enabled !== light.isEnabled() || lights !== light.intensity > 0 ||
    range !== (light as { range?: number }).range)
    shadows.requestSync();
}

/** View through `slotId`'s camera, or its Camera component `componentId`; a null slot returns the view to the Layer Camera. */
export function applyPossessCamera(
  scene: Scene,
  binding: SnapshotSceneBinding,
  slotId: number | null,
  componentId?: string,
): void {
  binding.possessedCameraSlotId = slotId;
  binding.possessedCameraComponentId = componentId;
  refreshPlayActiveCamera(scene, binding);
}

/**
 * A helper kind's hidden mesh, and the light or camera it drives when it has one. It only carries a transform in the
 * actor's hierarchy, so it holds no geometry.
 */
export function createPlayHelperMesh(
  scene: Scene,
  slotId: number,
  name: string,
  meshKind: string | null | undefined,
  binding: SnapshotSceneBinding | undefined,
  targets: PlayVisualTargets | undefined,
  illuminationPart: AssignMeshPart | undefined,
): Mesh {
  const mesh = new Mesh(name, scene);
  markPlayHelperVisual(mesh);
  const helper: ComponentIllumination = { mesh, componentId: illuminationPart?.componentId };
  if (meshKind?.startsWith("light:") && binding) {
    const kind = meshKind.slice("light:".length);
    const lights = targets?.lights ?? binding.lights;
    const lightName = `${AUTHORED_LIGHT_PREFIX}${slotId}${lights.has(slotId) ? `|${illuminationPart?.componentId ?? name}` : ""}`;
    const props = illuminationPart?.light ?? binding.lightProps.get(slotId);
    const light = createPlayLight(scene, lightName, kind, props);
    setAuthoredLightOrder(light, playSlotOrder(binding, slotId));
    if (!lights.has(slotId)) lights.set(slotId, light);
    helper.light = light;
    helper.lightProperties = props;
    // Off as authored: only switched off, a sun prepared behind another would light the Scene once that one hides.
    if (targets) setAuthoredLightEnabled(light, false);
    else if (!illuminationPart) applyPlayShadows(scene);
  }
  if (meshKind === "camera" && binding) {
    const cameras = targets?.cameras ?? binding.cameras;
    const camera = new UniversalCamera(
      `${AUTHORED_CAMERA_PREFIX}${slotId}${cameras.has(slotId) ? `|${illuminationPart?.componentId ?? name}` : ""}`,
      Vector3.Zero(),
      scene,
    );
    setUnfittedCameraPlanes(camera, DEFAULT_CAMERA_NEAR_CLIP, DEFAULT_CAMERA_FAR_CLIP);
    camera.rotationQuaternion = Quaternion.Identity();
    camera.rotation.set(0, 0, 0);
    camera.detachControl();
    camera.inputs.clear();
    const props = illuminationPart?.camera ?? binding.cameraProps.get(slotId);
    if (props) applyAuthoredCameraProperties(camera, props);
    // An actor is looked through its first Camera component.
    if (!cameras.has(slotId)) cameras.set(slotId, camera);
    helper.camera = camera;
    if (!targets) refreshPlayActiveCamera(scene, binding);
  }
  if (helper.light || helper.camera) {
    componentIllumination.set(mesh, helper);
    actorIllumination.set(mesh, [helper]);
    // A light or camera is created only with a binding: the slot's helpers are posed each apply from now on.
    binding!.illuminatedSlots.add(slotId);
    mesh.onDisposeObservable.addOnce(() => {
      helper.light?.dispose();
      helper.camera?.dispose();
      const lights = targets?.lights ?? binding?.lights;
      const cameras = targets?.cameras ?? binding?.cameras;
      if (helper.light && lights?.get(slotId) === helper.light) lights.delete(slotId);
      if (helper.camera && cameras?.get(slotId) === helper.camera) cameras.delete(slotId);
    });
  }
  return mesh;
}

const scratchAnchorScale = new Vector3();
const scratchAnchorRotation = new Quaternion();
const scratchAnchorPosition = new Vector3();

/**
 * World matrix behind the last transform written to each helper light or
 * camera. The write is a pure function of it, so an identical matrix is
 * skipped. Whatever else moves the driven object after the write must drop its
 * entry, or the unchanged matrix would leave that move in place.
 */
const writtenIlluminationWorlds = new WeakMap<Light | Camera, Float64Array>();

/** Whether `world` differs from the matrix last written to `driven`; records it when it does. */
function illuminationWorldChanged(driven: Light | Camera, world: Matrix): boolean {
  const next = world.m;
  const last = writtenIlluminationWorlds.get(driven);
  if (!last) {
    const first = new Float64Array(16);
    first.set(next);
    writtenIlluminationWorlds.set(driven, first);
    return true;
  }
  for (let i = 0; i < 16; i++) {
    if (last[i] !== next[i]) {
      last.set(next);
      return true;
    }
  }
  return false;
}

/**
 * Component meshes include every attachment and spring-arm socket transform.
 * Those ancestors are moved in place by other passes, so the matrix is always
 * recomputed; only the decompose and the light or camera write are skipped
 * when it matches what was last written.
 */
export function updateComponentIllumination(root: Mesh): void {
  for (const helper of actorIllumination.get(root) ?? []) {
    const world = helper.mesh.computeWorldMatrix(true);
    const driven = helper.camera ?? helper.light;
    if (driven && !illuminationWorldChanged(driven, world)) continue;
    world.decompose(scratchAnchorScale, scratchAnchorRotation, scratchAnchorPosition);
    if (helper.light) updateAuthoredLightTransform(helper.light, scratchAnchorPosition, scratchAnchorRotation);
    if (helper.camera) updateAuthoredCameraTransform(helper.camera, scratchAnchorPosition, scratchAnchorRotation);
  }
}

/** Turns the lights of a slot's root off while its actor is hidden, and back on as authored once it shows. */
export function setPlayLightsHidden(root: Mesh, hidden: boolean): void {
  let changed = false;
  for (const helper of actorIllumination.get(root) ?? []) {
    if (helper.light && setLightHidden(helper.light, hidden)) changed = true;
  }
  if (changed) sceneShadowController(root.getScene()).requestSync();
}

export function snapPlayCameraToPixelGrid(
  scene: Scene,
  binding: SnapshotSceneBinding,
): void {
  if (!binding.pixelPerfect) return;
  const camera = scene.activeCamera;
  // The pixel grid is an orthographic view's. Through a perspective lens a world unit is no fixed number of pixels, so
  // rounding the camera's place aligns nothing and only makes it step.
  if (!camera || camera.mode !== Camera.ORTHOGRAPHIC_CAMERA) return;
  const ppu =
    binding.pixelsPerUnit && binding.pixelsPerUnit > 0
      ? binding.pixelsPerUnit
      : 100;
  const { x, y } = camera.position;
  const matched = scenePixelMatchedLens(scene);
  const top = camera.orthoTop, bottom = camera.orthoBottom, left = camera.orthoLeft;
  let snappedX: number, snappedY: number;
  if (matched?.output && camera.mode === Camera.ORTHOGRAPHIC_CAMERA && top !== null && bottom !== null && left !== null && matched.output.height > 0) {
    // Pixel-matched: the view's left and bottom edges sit on the design-pixel grid (or the texel grid, zoomed out),
    // so texel edges fall between pixels even when the output is an odd number of pixels across.
    const grid = Math.min((top - bottom) / matched.output.height, 1 / ppu);
    snappedX = Math.round((x + left) / grid) * grid - left;
    snappedY = Math.round((y + bottom) / grid) * grid - bottom;
  } else {
    snappedX = snapToPixelGrid(x, ppu);
    snappedY = snapToPixelGrid(y, ppu);
  }
  camera.position.x = snappedX;
  camera.position.y = snappedY;
  // The snap moved the camera off its written pose; an unchanged pose must be rewritten.
  if (snappedX !== x || snappedY !== y) writtenIlluminationWorlds.delete(camera);
}
