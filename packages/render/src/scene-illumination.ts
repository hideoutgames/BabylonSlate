import { setAuthoredLightEnabled, setAuthoredLightOrder, syncDirectionalLightPolicy } from "./light-policy";
import { setSceneFogColor } from "./sky-fog";
import { sceneRenderTargetCaptures } from "./render-target-capture";
import { findSceneReflectionProbes, isEditorStaticMesh, sceneReflectionProbes } from "./reflection-probes";
import { setSceneStaticMeshes } from "./scene-static-meshes";
import { AreaRectLightGroup } from "./area-rect-light";
import { Light2DGroup, Occluder2DGroup } from "./light-2d-group";
import { scene2DLighting, setScene2DLighting, type Light2DRecord } from "./lights-2d";
import { authoredOccluders2D } from "./authored-occluders-2d";
import { authoredActorMatrices, authoredComponentActorTransform } from "./authored-transform-matrices";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { Light } from "@babylonjs/core/Lights/light";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3, type Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Scene } from "@babylonjs/core/scene";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { actorsHaveLights2D, LIGHT_2D_CLASS_ID, light2DBindings, type SerializedActor, type SerializedComponent, type SerializedScene } from "@haptic/core";
import {
  actorCameraComponent,
  DEFAULT_CAMERA_FIELD_OF_VIEW,
  DEFAULT_CAMERA_FAR_CLIP,
  DEFAULT_CAMERA_NEAR_CLIP,
  DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE,
  DEFAULT_LIGHT_RANGE,
  UNITS_PER_METRE,
  identitySerializedTransform,
  areaRectLightBindings,
  normalizeSceneFogSettings,
  sceneDefaultCameraActor,
  sceneEnvironmentTextureGuid,
  MIRROR_CLASS_ID,
  REFLECTION_PROBE_CLASS_ID,
  reflectionProbeStaticActors,
  pixelMatchedView,
  sceneLayerFitToAspect,
} from "@haptic/core";
import { spritePayloadFor, type MeshAssetContext } from "./mesh-assets";
import { sceneShadowController } from "./shadow-controller";
import { applyEnvironmentLighting } from "./environment-lighting";
import { sceneClearColor } from "./editor-clear-color";
import { syncEngineDefaultMaterialEmission } from "./default-material";
import { setSceneTwoD, setUnfittedCameraPlanes } from "./ortho-depth-fit";
import { setSceneEffectsAssets, updateSceneRenderingSettings } from "./render-settings";
import { asNumber } from "./as-number";

export const AUTHORED_LIGHT_PREFIX = "authoredLight:";
export const AUTHORED_CAMERA_PREFIX = "authoredCamera:";
export const HEMISPHERIC_FILL_LIGHT_CLASS_ID = "HemisphericFillLightComponent";
export const DEFAULT_HEMISPHERIC_FILL_INTENSITY = 0.9;

export type AuthoredLightProperties = {
  color?: [number, number, number] | number[];
  intensity?: number;
  enabled?: boolean;
  range?: number;
  innerAngle?: number;
  outerAngle?: number;
  castShadows?: boolean;
  shadowPriority?: number;
  groundColor?: [number, number, number] | number[];
};

export type AuthoredCameraProperties = {
  projectionMode?: "perspective" | "orthographic" | string;
  fieldOfView?: number;
  orthographicSize?: number;
  nearClip?: number;
  farClip?: number;
};

export type SyncIlluminationOptions = {
  stealActiveCamera?: boolean;
  restoreCamera?: Camera | null;
  assets?: MeshAssetContext;
  onDiagnostic?: (message: string) => void;
};

type AuthoredState = {
  areaLights: Map<string, AreaRectLightGroup>;
  lights2D: Map<string, Light2DGroup>;
  /** Each actor's 2D shadow casters, with what they were built from (its collider components, assets and scale). */
  occluders2D: Map<string, { group: Occluder2DGroup; source: string; assets: unknown[] }>;
  lights: Map<string, Light>;
  cameras: Map<string, Camera>;
  lightKinds: Map<string, string>;
};

const stateByScene = new WeakMap<Scene, AuthoredState>();

function stateOf(scene: Scene): AuthoredState {
  let state = stateByScene.get(scene);
  if (!state) {
    state = {
      areaLights: new Map(),
      lights2D: new Map(),
      occluders2D: new Map(),
      lights: new Map(),
      cameras: new Map(),
      lightKinds: new Map(),
    };
    stateByScene.set(scene, state);
  }
  return state;
}

function asRgb(value: unknown): Color3 {
  if (Array.isArray(value) && value.length >= 3) {
    return new Color3(Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0);
  }
  return Color3.White();
}

function degreesToRadians(degrees: unknown, fallback: number): number {
  return (asNumber(degrees, fallback) * Math.PI) / 180;
}

function actorPosition(actor: SerializedActor): Vector3 {
  const [x, y, z] = actor.transform.position;
  return new Vector3(x, y, z);
}

function actorRotation(actor: SerializedActor): Quaternion {
  const [x, y, z, w] = actor.transform.rotation;
  return new Quaternion(x, y, z, w);
}

const scratchComposeRotation = new Quaternion();
const scratchComposeLocalRotation = new Quaternion();
const scratchComposeOffset = new Vector3();

/** Actor pose times a component-local pose, shared by the editor and Play:
 * the local position is scaled by the actor scale and rotated by the actor
 * rotation, then the rotations compose. Writes into the outputs. */
export function composeActorComponentTransformToRef(
  actor: {
    position: { x: number; y: number; z: number };
    rotation: { x: number; y: number; z: number; w: number };
    scale: { x: number; y: number; z: number };
  },
  local: {
    position: readonly [number, number, number];
    rotation: readonly [number, number, number, number];
  },
  outPosition: Vector3,
  outRotation: Quaternion,
): void {
  const { position, rotation, scale } = actor;
  scratchComposeRotation.set(rotation.x, rotation.y, rotation.z, rotation.w);
  scratchComposeOffset
    .set(
      local.position[0] * scale.x,
      local.position[1] * scale.y,
      local.position[2] * scale.z,
    )
    .applyRotationQuaternionInPlace(scratchComposeRotation);
  outPosition.set(
    position.x + scratchComposeOffset.x,
    position.y + scratchComposeOffset.y,
    position.z + scratchComposeOffset.z,
  );
  const [lx, ly, lz, lw] = local.rotation;
  scratchComposeLocalRotation.set(lx, ly, lz, lw);
  scratchComposeRotation.multiplyToRef(scratchComposeLocalRotation, outRotation);
}

export function composeActorComponentTransform(
  actor: SerializedActor,
  component: SerializedComponent | undefined,
): { position: Vector3; rotation: Quaternion } {
  const composed = { position: new Vector3(), rotation: new Quaternion() };
  composeActorComponentTransformToRef(
    {
      position: actorPosition(actor),
      rotation: actorRotation(actor),
      scale: Vector3.FromArray(actor.transform.scale),
    },
    component ? authoredComponentActorTransform(actor, component) : identitySerializedTransform(),
    composed.position,
    composed.rotation,
  );
  return composed;
}

const scratchWorldPose = {
  position: new Vector3(),
  rotation: new Quaternion(),
  scale: new Vector3(),
};
const scratchWorldComponent = { position: new Vector3(), rotation: new Quaternion() };

/** The same local offset as composeActorComponentTransform, applied to a
 * parent-resolved actor world matrix. Callers copy the reused result. */
function composeWorldComponentTransform(
  world: Matrix,
  actor: Pick<SerializedActor, "components">,
  component: SerializedComponent | undefined,
): { position: Vector3; rotation: Quaternion } {
  world.decompose(scratchWorldPose.scale, scratchWorldPose.rotation, scratchWorldPose.position);
  composeActorComponentTransformToRef(
    scratchWorldPose,
    component ? authoredComponentActorTransform(actor, component) : identitySerializedTransform(),
    scratchWorldComponent.position,
    scratchWorldComponent.rotation,
  );
  return scratchWorldComponent;
}

/** Readable diagnostic names, matching the editor's component names. */
const ATTACHED_COMPONENT_LABELS: Readonly<Record<string, string>> = {
  LightComponent: "Light",
  [HEMISPHERIC_FILL_LIGHT_CLASS_ID]: "Hemispheric Fill Light",
  CameraComponent: "Camera",
};

/** Attached actors use their parent-resolved world pose. Cyclic or missing
 * attachments keep the actor's local pose and report why. */
function composeAttachedComponentTransform(
  actor: SerializedActor,
  component: SerializedComponent,
  actorWorld: (actor: SerializedActor) => Matrix,
  onDiagnostic: ((message: string) => void) | undefined,
): { position: Vector3; rotation: Quaternion } {
  if (!actor.parentId) return composeActorComponentTransform(actor, component);
  try {
    return composeWorldComponentTransform(actorWorld(actor), actor, component);
  } catch (error) {
    const label = ATTACHED_COMPONENT_LABELS[component.classId] ?? component.classId;
    onDiagnostic?.(`${label} ${actor.id}: ${String(error)}`);
    return composeActorComponentTransform(actor, component);
  }
}

/** The editor's authored component pose, parent-resolved like the realtime
 * light or camera (local on a broken attachment). Returns fresh objects. */
export function composeAuthoredComponentTransform(
  actor: SerializedActor,
  component: SerializedComponent,
  actors: readonly SerializedActor[],
): { position: Vector3; rotation: Quaternion } {
  const composed = actor.parentId
    ? composeAttachedComponentTransform(actor, component, authoredActorMatrices(actors), undefined)
    : composeActorComponentTransform(actor, component);
  return { position: composed.position.clone(), rotation: composed.rotation.clone() };
}

function actorForwardFromRotation(rotation: {
  x: number;
  y: number;
  z: number;
  w: number;
}): Vector3 {
  return Vector3.Forward().applyRotationQuaternion(
    new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w),
  );
}

function actorUpFromRotation(rotation: {
  x: number;
  y: number;
  z: number;
  w: number;
}): Vector3 {
  return Vector3.Up().applyRotationQuaternion(
    new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w),
  );
}

export function isAuthoredLightClassId(classId: string): boolean {
  return classId === "LightComponent" || classId === HEMISPHERIC_FILL_LIGHT_CLASS_ID || classId === "AreaRectLightComponent" || classId === LIGHT_2D_CLASS_ID;
}

function lightKindOf(component: { properties: Record<string, unknown> }): string {
  const kind = String(component.properties.lightKind ?? "point");
  return kind === "directional" || kind === "spot" ? kind : "point";
}

/** A batch caller passes `syncPolicy: false` and runs syncDirectionalLightPolicy once after its last light. */
export function applyAuthoredLightProperties(
  light: Light,
  properties: AuthoredLightProperties,
  syncPolicy = true,
): void {
  light.intensity = asNumber(
    properties.intensity,
    light instanceof HemisphericLight ? DEFAULT_HEMISPHERIC_FILL_INTENSITY : 1,
  );
  light.diffuse = asRgb(properties.color);
  setAuthoredLightEnabled(light, properties.enabled !== false, syncPolicy);
  sceneShadowController(light.getScene()).register(light, properties.castShadows === true, properties.shadowPriority);
  const range = asNumber(properties.range, DEFAULT_LIGHT_RANGE);
  if (light instanceof PointLight || light instanceof SpotLight) {
    light.range = range > 0 ? range : DEFAULT_LIGHT_RANGE;
  }
  if (light instanceof SpotLight) {
    light.angle = degreesToRadians(properties.outerAngle, 45);
    light.innerAngle = degreesToRadians(properties.innerAngle, 30);
  }
  if (light instanceof HemisphericLight) {
    light.groundColor = asRgb(properties.groundColor ?? [0, 0, 0]);
  }
}

/**
 * The Babylon light a Play light part (`light:{kind}`) draws as, with `properties` applied (registering its shadows):
 * a hemispheric, directional or spot light, and a point light for any other kind. The caller poses it and syncs the
 * shadow maps. Play's spawned and scene actors share it, so their defines match.
 */
export function createPlayLight(scene: Scene, name: string, kind: string, properties?: AuthoredLightProperties): Light {
  const light =
    kind === "hemispheric"
      ? new HemisphericLight(name, new Vector3(0, 1, 0), scene)
      : kind === "directional"
        ? new DirectionalLight(name, new Vector3(0, 0, 1), scene)
        : kind === "spot"
          ? new SpotLight(name, Vector3.Zero(), new Vector3(0, 0, 1), Math.PI / 3, 2, scene)
          : new PointLight(name, Vector3.Zero(), scene);
  if (properties) applyAuthoredLightProperties(light, properties);
  return light;
}

const CAMERA_LENS_FALLBACK_ASPECT = 16 / 9;

const authoredCameraAspects = new WeakMap<Camera, number>();

function setAuthoredCameraAspect(camera: Camera, aspect: number): void {
  if (!authoredCameraAspects.has(camera)) {
    // The read below recomputes, and notifies again, whenever Babylon's projection cache cannot synchronize (a render
    // size of 0 or NaN, as while the context is lost): the nested notification adjusts nothing, or it would recurse
    // until the stack overflows.
    let adjusting = false;
    camera.onProjectionMatrixChangedObservable.add((current) => {
      if (current.mode !== Camera.PERSPECTIVE_CAMERA || adjusting) return;
      adjusting = true;
      try {
        adjustAuthoredProjection(current);
      } finally {
        adjusting = false;
      }
    });
  }
  authoredCameraAspects.set(camera, aspect);
  camera.getProjectionMatrix(true);
}

function adjustAuthoredProjection(current: Camera): void {
  // Babylon has populated its projection cache before this notification.
  // Keep its depth calculation live: skybox draws temporarily set maxZ to 0.
  const projection = current.getProjectionMatrix();
  const m = projection.m;
  const authoredAspect = authoredCameraAspects.get(current)!;
  if (current.fovMode === Camera.FOVMODE_VERTICAL_FIXED) {
    projection.setRowFromFloats(0, m[5]! / authoredAspect, m[1]!, m[2]!, m[3]!);
  } else {
    projection.setRowFromFloats(1, m[4]!, m[0]! * authoredAspect, m[6]!, m[7]!);
  }
}

export function cameraRenderAspect(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return CAMERA_LENS_FALLBACK_ASPECT;
  }
  return width / height;
}

function lensPropertiesFromCamera(camera: Camera): AuthoredCameraProperties {
  // The authored lens, never one a lens extent already widened, unless something changed the camera's lens since.
  const applied = authoredLenses.get(camera);
  const orthoTop = Math.abs(camera.orthoTop ?? DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE);
  return {
    projectionMode:
      camera.mode === Camera.ORTHOGRAPHIC_CAMERA ? "orthographic" : "perspective",
    fieldOfView: applied && camera.fov === applied.fov ? applied.fieldOfView : (camera.fov * 180) / Math.PI,
    orthographicSize: applied && orthoTop === applied.ortho ? applied.orthographicSize : orthoTop,
    nearClip: camera.minZ,
    farClip: camera.maxZ,
  };
}

/**
 * Each camera's authored field of view (degrees) and orthographic size, before any lens extent widened them, and the
 * values it applied: a camera whose lens something else changed since reads back as that change.
 */
const authoredLenses = new WeakMap<Camera, { fieldOfView: number; orthographicSize: number; fov: number; ortho: number }>();
/** Per Scene: how much more world its view shows vertically than the design size (`pixelatedLensExtent`). */
const lensExtents = new WeakMap<Scene, number>();
const viewAspects = new WeakMap<Scene, number>();

/** The aspect a Scene's authored cameras frame: its view's (`setSceneCameraAspect`), else the Engine's render size. */
export function sceneCameraAspect(scene: Scene): number {
  const engine = scene.getEngine();
  return viewAspects.get(scene) ?? cameraRenderAspect(engine.getRenderWidth(), engine.getRenderHeight());
}

/**
 * Records the aspect of the view a Scene draws in. Views share one Engine, whose size is the last drawn view's, so a
 * camera made before its own view draws would otherwise keep another view's aspect.
 */
export function setSceneCameraAspect(scene: Scene, aspect: number): void {
  if (viewAspects.get(scene) === aspect) return;
  viewAspects.set(scene, aspect);
  refreshAuthoredCameraLenses(scene);
}

/**
 * A Scene whose orthographic cameras are pixel-matched (`pixel-matched-camera.ts`): the design resolution, Pixels per
 * Unit and, in Play, the output in design pixels (`sceneLayerOutputDesignSize`). Without an output (editor previews)
 * the design size widened to the lens's aspect stands for it.
 */
export type ScenePixelMatchedLens = {
  design: { width: number; height: number };
  pixelsPerUnit: number;
  output?: { width: number; height: number };
};
const pixelMatchedLenses = new WeakMap<Scene, ScenePixelMatchedLens>();

/** The Scene's pixel-matched lens (`setScenePixelMatchedLens`), or undefined. */
export function scenePixelMatchedLens(scene: Scene): Readonly<ScenePixelMatchedLens> | undefined {
  return pixelMatchedLenses.get(scene);
}

/** Pixel-matches the Scene's orthographic cameras, or with null returns them to their authored Orthographic Size. */
export function setScenePixelMatchedLens(scene: Scene, lens: ScenePixelMatchedLens | null): void {
  const previous = pixelMatchedLenses.get(scene);
  if (JSON.stringify(previous ?? null) === JSON.stringify(lens)) return;
  if (lens) pixelMatchedLenses.set(scene, { design: { ...lens.design }, pixelsPerUnit: lens.pixelsPerUnit, ...(lens.output ? { output: { ...lens.output } } : {}) });
  else pixelMatchedLenses.delete(scene);
  refreshAuthoredCameraLenses(scene);
}

/**
 * Half the width and height an orthographic lens with `orthographicSize` frames on `scene` at `aspect`: the authored
 * size widened by the lens extent, or the pixel-matched view while the Scene has one.
 */
export function authoredOrthoHalfSize(
  scene: Scene,
  orthographicSize: number,
  aspect: number,
  extent = 1,
): { halfWidth: number; halfHeight: number } {
  const matched = pixelMatchedLenses.get(scene);
  if (matched) {
    const view = pixelMatchedView(2 * orthographicSize, {
      design: matched.design,
      pixelsPerUnit: matched.pixelsPerUnit,
      output: matched.output ?? sceneLayerFitToAspect(matched.design, aspect),
    });
    return { halfWidth: view.width / 2, halfHeight: view.height / 2 };
  }
  const widen = Number.isFinite(extent) && extent > 1 ? extent : 1;
  return { halfWidth: orthographicSize * widen * aspect, halfHeight: orthographicSize * widen };
}

/**
 * Sets how much more world a Scene's cameras show vertically than the authored lens frames: a pixelated framebuffer
 * extended past the design size keeps the design size's scale and shows more of the scene in the extra rows.
 */
/** How much more world the Scene's cameras show vertically than their authored lens frames (`setSceneCameraLensExtent`). */
export function sceneCameraLensExtent(scene: Scene): number {
  return lensExtents.get(scene) ?? 1;
}

export function setSceneCameraLensExtent(scene: Scene, extent: number): void {
  const value = Number.isFinite(extent) && extent > 1 ? extent : 1;
  if ((lensExtents.get(scene) ?? 1) === value) return;
  if (value === 1) lensExtents.delete(scene);
  else lensExtents.set(scene, value);
  refreshAuthoredCameraLenses(scene);
}

/** `extent` widens the authored lens vertically (`setSceneCameraLensExtent`): orthographic size and the field of view's tangent. */
export function applyAuthoredCameraLens(
  camera: Camera,
  properties: AuthoredCameraProperties,
  aspect: number,
  extent = 1,
): void {
  camera.unfreezeProjectionMatrix();
  // An orthographic camera of a 2D Scene draws with planes fitted to the content instead (`fitsOrthographicDepth`).
  const near = asNumber(properties.nearClip, DEFAULT_CAMERA_NEAR_CLIP);
  setUnfittedCameraPlanes(camera, near, Math.max(near + 0.01 * UNITS_PER_METRE, asNumber(properties.farClip, DEFAULT_CAMERA_FAR_CLIP)));
  const fovDeg = asNumber(properties.fieldOfView, DEFAULT_CAMERA_FIELD_OF_VIEW);
  const authoredOrtho = Math.max(
    asNumber(properties.orthographicSize, DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE) ||
      DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE,
    0.01,
  );
  const widen = Number.isFinite(extent) && extent > 1 ? extent : 1;
  camera.fov = 2 * Math.atan(Math.tan((fovDeg * Math.PI) / 360) * widen);
  const safeAspect =
    Number.isFinite(aspect) && aspect > 0 ? aspect : CAMERA_LENS_FALLBACK_ASPECT;
  const { halfWidth, halfHeight } = authoredOrthoHalfSize(camera.getScene(), authoredOrtho, safeAspect, widen);
  authoredLenses.set(camera, { fieldOfView: fovDeg, orthographicSize: authoredOrtho, fov: camera.fov, ortho: halfHeight });
  if (properties.projectionMode === "orthographic") {
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoTop = halfHeight;
    camera.orthoBottom = -halfHeight;
    camera.orthoLeft = -halfWidth;
    camera.orthoRight = halfWidth;
    return;
  }
  camera.mode = Camera.PERSPECTIVE_CAMERA;
  setAuthoredCameraAspect(camera, safeAspect);
}

export function applyAuthoredCameraProperties(
  camera: Camera,
  properties: AuthoredCameraProperties,
): void {
  applyAuthoredCameraLens(
    camera,
    properties,
    sceneCameraAspect(camera.getScene()),
    lensExtents.get(camera.getScene()) ?? 1,
  );
}

export function refreshAuthoredCameraLenses(scene: Scene): void {
  const aspect = sceneCameraAspect(scene);
  const extent = lensExtents.get(scene) ?? 1;
  const seen = new Set<Camera>();
  const state = stateByScene.get(scene);
  if (state) {
    for (const camera of state.cameras.values()) {
      seen.add(camera);
      applyAuthoredCameraLens(camera, lensPropertiesFromCamera(camera), aspect, extent);
    }
  }
  for (const camera of scene.cameras) {
    if (seen.has(camera) || !camera.name.startsWith(AUTHORED_CAMERA_PREFIX)) {
      continue;
    }
    applyAuthoredCameraLens(camera, lensPropertiesFromCamera(camera), aspect, extent);
  }
}

function detachCameraInputs(camera: UniversalCamera): void {
  camera.detachControl();
  camera.inputs.clear();
}

function createLight(
  scene: Scene,
  actor: SerializedActor,
  component: SerializedComponent,
  kind: string,
  identity = actor.id,
): Light {
  const name = `${AUTHORED_LIGHT_PREFIX}${identity}`;
  const composed = composeActorComponentTransform(actor, component);
  const direction = actorForwardFromRotation(composed.rotation);
  if (kind === "hemispheric") {
    return new HemisphericLight(name, actorUpFromRotation(composed.rotation), scene);
  }
  if (kind === "directional") {
    const light = new DirectionalLight(name, direction, scene);
    light.position.copyFrom(composed.position);
    return light;
  }
  if (kind === "spot") {
    return new SpotLight(
      name,
      composed.position,
      direction,
      Math.PI / 3,
      2,
      scene,
    );
  }
  return new PointLight(name, composed.position, scene);
}

function createCamera(
  scene: Scene,
  actor: SerializedActor,
  component: SerializedComponent,
  identity = actor.id,
): UniversalCamera {
  const composed = composeActorComponentTransform(actor, component);
  const camera = new UniversalCamera(
    `${AUTHORED_CAMERA_PREFIX}${identity}`,
    composed.position,
    scene,
  );
  camera.rotationQuaternion = composed.rotation;
  camera.rotation.set(0, 0, 0);
  detachCameraInputs(camera);
  return camera;
}

export function updateAuthoredLightTransform(
  light: Light,
  position: { x: number; y: number; z: number },
  rotation?: { x: number; y: number; z: number; w: number },
): void {
  if ("position" in light) {
    (light as PointLight).position.set(position.x, position.y, position.z);
  }
  if (rotation && light instanceof HemisphericLight) {
    light.direction.copyFrom(actorUpFromRotation(rotation));
    return;
  }
  if (rotation && (light instanceof DirectionalLight || light instanceof SpotLight)) {
    const direction = actorForwardFromRotation(rotation);
    light.direction.copyFrom(direction);
  }
}

export function updateAuthoredCameraTransform(
  camera: Camera,
  position: { x: number; y: number; z: number },
  rotation: { x: number; y: number; z: number; w: number },
): void {
  const gameCamera = camera as UniversalCamera;
  gameCamera.position.set(position.x, position.y, position.z);
  if (!gameCamera.rotationQuaternion) {
    gameCamera.rotationQuaternion = Quaternion.Identity();
  }
  gameCamera.rotationQuaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
  gameCamera.rotation.set(0, 0, 0);
}

function authoredComponentKey(actorId: string, componentId: string): string {
  return `${actorId}|${componentId}`;
}

export function syncAuthoredCamerasFromMeshes(
  scene: Scene,
  sceneData: SerializedScene,
  meshForActor: (actorId: string) => AbstractMesh | null,
): void {
  const state = stateByScene.get(scene);
  // Gizmo drags call this on every pointer move; most scenes author no camera.
  if (!state || state.cameras.size === 0) return;
  for (const actor of sceneData.actors) {
    const mesh = meshForActor(actor.id);
    if (!mesh) continue;
    // Drag moves call this for every actor; only camera actors need a fresh matrix.
    let world: Matrix | undefined;
    for (const component of actor.components) {
      if (component.classId !== "CameraComponent") continue;
      const camera = state.cameras.get(authoredComponentKey(actor.id, component.id));
      if (!camera) continue;
      world ??= mesh.computeWorldMatrix(true);
      const composed = composeWorldComponentTransform(world, actor, component);
      updateAuthoredCameraTransform(camera, composed.position, composed.rotation);
    }
  }
}

/** Gizmo preview uses the live actor matrix; component chains stay owned. */
/** The editor's record of an authored 2D light (its billboard's status reads it), if the Scene has synced it. */
export function authoredLight2DRecord(scene: Scene, actorId: string, componentId: string): Light2DRecord | undefined {
  return stateByScene.get(scene)?.lights2D.get(actorId)?.record(componentId);
}

export function syncAuthoredAreaLightsFromMeshes(scene: Scene, meshForActor: (actorId: string) => AbstractMesh | null): void {
  const state = stateByScene.get(scene);
  if (!state) return;
  for (const [id, group] of state.areaLights) {
    const mesh = meshForActor(id);
    if (mesh) group.setWorld(mesh.computeWorldMatrix(true));
  }
  // 2D lights follow a gizmo drag as area lights do: their records are data, so a pose costs nothing to redraw.
  for (const [id, group] of state.lights2D) {
    const mesh = meshForActor(id);
    if (mesh) group.setWorld(mesh.computeWorldMatrix(true));
  }
  for (const [id, entry] of state.occluders2D) {
    const mesh = meshForActor(id);
    if (mesh) entry.group.setWorld(mesh.computeWorldMatrix(true));
  }
}

/** Components that make or shape an actor's 2D physics casters (its Colliders, Blocking Volume and Movement capsule). */
const BODY_CASTER_CLASSES = new Set([
  "ColliderComponent", "BlockingVolumeComponent", "MovementComponent", "RigidBodyComponent",
  "NavAgentComponent", "RagdollComponent", "WaterBuoyancyComponent",
]);

/**
 * Keeps the actor's 2D shadow casters in a 2D-lit Scene (no other Scene pays for them), rebuilt only when its
 * Collider, Sprite or Tilemap components or their assets change; its world (scale included) poses them. Colliders
 * cast only in a 2D physics Scene, as Play's 2D world reads them.
 */
function syncAuthoredOccluders(scene: Scene, state: AuthoredState, sceneData: SerializedScene, actor: SerializedActor, worldOf: () => Matrix,
  assets: MeshAssetContext | undefined, live: Set<string>): void {
  if (!scene2DLighting(scene)) return;
  const colliders2D = sceneData.settings.physicsWorld === "2d";
  const casters = actor.components.filter((component) =>
    (colliders2D && BODY_CASTER_CLASSES.has(component.classId)) ||
    component.classId === "SpriteComponent" || component.classId === "TilemapComponent");
  if (!casters.length) return;
  // An actor whose attachment is missing has no world pose; its lights report that, and it casts nothing.
  let world: Matrix;
  try { world = worldOf(); } catch { return; }
  live.add(actor.id);
  const guid = (value: unknown) => typeof value === "string" ? value : "";
  const used = [
    ...casters.map((component) => component.classId === "TilemapComponent"
      ? assets?.tilemaps?.get(guid(component.properties.assetGuid))
      : component.classId === "SpriteComponent" ? spritePayloadFor(assets, component.properties.assetGuid) : undefined),
    assets?.tilesets, assets?.pixelsPerUnit,
  ];
  // A Blocking Volume's box follows the world scale and a Movement capsule stays upright, so both read the pose.
  const m = world.m;
  const pose = { scale: { x: Math.hypot(m[0]!, m[1]!), y: Math.hypot(m[4]!, m[5]!) }, angle: Math.atan2(m[1]!, m[0]!) };
  const bodyPosed = colliders2D && actor.components.some((component) => component.classId === "BlockingVolumeComponent" || component.classId === "MovementComponent");
  // A component of another kind above a caster (a Mesh, a Spring Arm) moves it too.
  const placed = casters.map((component) => component.parentId ? authoredComponentActorTransform(actor, component) : null);
  const source = JSON.stringify([casters, placed, colliders2D, bodyPosed ? pose : null]);
  let entry = state.occluders2D.get(actor.id);
  if (!entry) { entry = { group: new Occluder2DGroup(scene), source: "", assets: [] }; state.occluders2D.set(actor.id, entry); }
  if (entry.source !== source || entry.assets.length !== used.length || entry.assets.some((asset, index) => asset !== used[index])) {
    const built = authoredOccluders2D(actor, assets, colliders2D, pose);
    entry.group.update(built.shapes, built.bodyShapes);
    entry.source = source;
    entry.assets = used;
  }
  entry.group.setWorld(world);
}

/**
 * Applies the Scene's environment settings. Its Shading Mode 2D surfaces draw lit when it holds a 2D Light or, in Play,
 * may spawn one (`spawnsLights2D`), decided here so Play compiles that variant at its load.
 */
export function applySceneEnvironment(
  scene: Scene,
  sceneData: SerializedScene,
  options: { assets?: MeshAssetContext; spawnsLights2D?: boolean } = {},
): void {
  const settings = sceneData.settings;
  scene.clearColor = sceneClearColor(settings.environmentColor);
  syncEngineDefaultMaterialEmission(scene, sceneData.viewportMode === "2d");
  setSceneTwoD(scene, sceneData.viewportMode === "2d");
  setScene2DLighting(scene, options.spawnsLights2D === true || actorsHaveLights2D(sceneData.actors));
  if (settings.fogEnabled) {
    const fog = normalizeSceneFogSettings(settings);
    scene.fogMode =
      fog.fogMode === "exponential"
        ? Scene.FOGMODE_EXP
        : fog.fogMode === "exponentialSquared"
          ? Scene.FOGMODE_EXP2
          : Scene.FOGMODE_LINEAR;
    scene.fogEnabled = true;
    setSceneFogColor(scene, asRgb(settings.fogColor), settings.fogMatchesSky !== false);
    scene.fogDensity = fog.fogDensity;
    scene.fogStart = fog.fogStart;
    scene.fogEnd = fog.fogEnd;
  } else {
    scene.fogMode = Scene.FOGMODE_NONE;
    scene.fogEnabled = false;
  }
  updateSceneRenderingSettings(scene, undefined, undefined, undefined, settings.environmentLighting ?? {});
  applyEnvironmentLighting(scene, sceneEnvironmentTextureGuid(settings), options.assets, {
    skybox: settings.environmentSource === "skybox",
  });
  setSceneEffectsAssets(scene, options.assets);
}

function resolveDefaultCameraKey(sceneData: SerializedScene): string | null {
  const actor = sceneDefaultCameraActor(sceneData);
  const component = actor ? actorCameraComponent(actor) : null;
  return actor && component ? authoredComponentKey(actor.id, component.id) : null;
}

/**
 * Incrementally sync authored lights/cameras from the scene document.
 * Play callers pass `stealActiveCamera: true` so the named Default Camera
 * becomes `activeCamera` when it exists. Editor callers pass false (or the
 * Game Camera preview toggle) so the orbit camera stays in control.
 */
export function syncAuthoredIllumination(
  scene: Scene,
  sceneData: SerializedScene,
  options: SyncIlluminationOptions = {},
): void {
  for (const _progress of syncAuthoredIlluminationSteps(scene, sceneData, options)) {
    // Immediate consumers drain the same ordered work without yielding.
    void _progress;
  }
}

const staticMeshDocuments = new WeakMap<Scene, SerializedScene>();

/**
 * Tells the Scene which meshes belong to actors that never move, while the document has a Mirror (its own Reflects or
 * the quality level's cap can have it draw only the moving ones: `setSceneStaticMeshes`); other documents pay nothing.
 */
function syncStaticMeshes(scene: Scene, sceneData: SerializedScene): void {
  if (staticMeshDocuments.get(scene) === sceneData) return;
  staticMeshDocuments.set(scene, sceneData);
  const asked = sceneData.actors.some((actor) => actor.components.some((component) => component.classId === MIRROR_CLASS_ID));
  if (!asked) {
    setSceneStaticMeshes(scene, null);
    return;
  }
  const statics = reflectionProbeStaticActors(sceneData.actors);
  setSceneStaticMeshes(scene, (mesh) => isEditorStaticMesh(mesh, statics));
}

/** Ordered actor work; the caller owns cancellation and rendering obstruction. */
export function* syncAuthoredIlluminationSteps(
  scene: Scene,
  sceneData: SerializedScene,
  options: SyncIlluminationOptions = {},
): Generator<number, void, unknown> {
  const state = stateOf(scene);
  const previousActive = scene.activeCamera;
  const captures = sceneRenderTargetCaptures(scene);
  captures.setAssets(options.assets?.renderTargets, options.assets?.renderTargetTextures);
  captures.syncAuthored(sceneData);
  // A controller exists only while some document had a probe; others pay nothing.
  if (findSceneReflectionProbes(scene) || sceneData.actors.some((actor) => actor.components.some((component) => component.classId === REFLECTION_PROBE_CLASS_ID)))
    sceneReflectionProbes(scene).syncAuthored(sceneData);
  syncStaticMeshes(scene, sceneData);
  applySceneEnvironment(scene, sceneData, { assets: options.assets });

  const liveLights = new Set<string>();
  const liveCameras = new Set<string>();
  const liveAreaLights = new Set<string>();
  const liveLights2D = new Set<string>();
  const liveOccluders2D = new Set<string>();
  const actorWorld = authoredActorMatrices(sceneData.actors);


  let lightsApplied = 0;
  let completed = 0;
  const total = Math.max(1, sceneData.actors.length);
  for (const actor of sceneData.actors) {
    // A hidden actor's lights are off, as in Play.
    const areaBindings = actor.visible ? areaRectLightBindings(actor.components) : [];
    if (areaBindings.length) {
      liveAreaLights.add(actor.id);
      let group = state.areaLights.get(actor.id);
      if (!group) { group = new AreaRectLightGroup(scene, `authoredAreaLight:${actor.id}`, options.onDiagnostic); state.areaLights.set(actor.id, group); }
      try {
        group.setWorld(actorWorld(actor));
        group.update(areaBindings, options.assets?.areaEmissions);
      } catch (error) {
        group.update([]);
        options.onDiagnostic?.(`Rectangular Area Light ${actor.id}: ${String(error)}`);
      }
    }
    syncAuthoredOccluders(scene, state, sceneData, actor, () => actorWorld(actor), options.assets, liveOccluders2D);
    if (actor.visible && actor.components.some((component) => component.classId === LIGHT_2D_CLASS_ID)) {
      // An actor whose attachment is missing has no world pose: its 2D lights report it rather than stop the sync.
      try {
        const world = actorWorld(actor);
        liveLights2D.add(actor.id);
        let group = state.lights2D.get(actor.id);
        if (!group) { group = new Light2DGroup(scene); state.lights2D.set(actor.id, group); }
        group.setWorld(world);
        group.update(light2DBindings(actor.components));
      } catch (error) {
        options.onDiagnostic?.(`2D Light ${actor.id}: ${String(error)}`);
      }
    }
    const lightComponents = actor.components.filter(component =>
      component.classId === HEMISPHERIC_FILL_LIGHT_CLASS_ID || component.classId === "LightComponent");
    for (const [index, lightComponent] of lightComponents.entries()) {
      const key = authoredComponentKey(actor.id, lightComponent.id);
      liveLights.add(key);
      const kind = lightComponent.classId === HEMISPHERIC_FILL_LIGHT_CLASS_ID ? "hemispheric" : lightKindOf(lightComponent);
      let light = state.lights.get(key);
      if (light && state.lightKinds.get(key) !== kind) {
        light.dispose();
        light = undefined;
      }
      if (!light) {
        light = createLight(scene, actor, lightComponent, kind, index === 0 ? actor.id : key);
        state.lights.set(key, light);
        state.lightKinds.set(key, kind);
      }
      applyAuthoredLightProperties(light, actor.visible ? lightComponent.properties : { ...lightComponent.properties, enabled: false }, false);
      setAuthoredLightOrder(light, lightsApplied++);
      {
        const composed = composeAttachedComponentTransform(actor, lightComponent, actorWorld, options.onDiagnostic);
        updateAuthoredLightTransform(
          light,
          {
            x: composed.position.x,
            y: composed.position.y,
            z: composed.position.z,
          },
          {
            x: composed.rotation.x,
            y: composed.rotation.y,
            z: composed.rotation.z,
            w: composed.rotation.w,
          },
        );
      }

    }
    const cameraComponents = actor.components.filter(component => component.classId === "CameraComponent");
    for (const [index, cameraComponent] of cameraComponents.entries()) {
      const key = authoredComponentKey(actor.id, cameraComponent.id);
      liveCameras.add(key);
      let camera = state.cameras.get(key);
      if (!camera) {
        camera = createCamera(scene, actor, cameraComponent, index === 0 ? actor.id : key);
        state.cameras.set(key, camera);
      }
      applyAuthoredCameraProperties(camera, cameraComponent.properties);
      {
        const composed = composeAttachedComponentTransform(actor, cameraComponent, actorWorld, options.onDiagnostic);
        updateAuthoredCameraTransform(
          camera,
          {
            x: composed.position.x,
            y: composed.position.y,
            z: composed.position.z,
          },
          {
            x: composed.rotation.x,
            y: composed.rotation.y,
            z: composed.rotation.z,
            w: composed.rotation.w,
          },
        );
      }
    }
    yield 0.7 * ++completed / total;
  }
  // Each light skipped the scene-wide pass above; the policy reads only final state.
  if (lightsApplied) syncDirectionalLightPolicy(scene);

  completed = 0;
  const retireTotal = Math.max(1, state.lights.size + state.cameras.size);
  for (const [actorId, light] of state.lights) {
    if (!liveLights.has(actorId)) {
      light.dispose();
      state.lights.delete(actorId);
      state.lightKinds.delete(actorId);
    }
    yield 0.7 + 0.3 * ++completed / retireTotal;
  }
  for (const [actorId, camera] of state.cameras) {
    if (!liveCameras.has(actorId)) {
      camera.dispose();
      state.cameras.delete(actorId);
    }
    yield 0.7 + 0.3 * ++completed / retireTotal;
  }

  const shadows = sceneShadowController(scene);
  for (const [id, group] of state.areaLights) if (!liveAreaLights.has(id)) { group.dispose(); state.areaLights.delete(id); }
  for (const [id, group] of state.lights2D) if (!liveLights2D.has(id)) { group.dispose(); state.lights2D.delete(id); }
  for (const [id, entry] of state.occluders2D) if (!liveOccluders2D.has(id)) { entry.group.dispose(); state.occluders2D.delete(id); }


  const namedId = resolveDefaultCameraKey(sceneData);
  const named = namedId ? state.cameras.get(namedId) : undefined;
  if (options.stealActiveCamera && named) {
    scene.activeCamera = named;
  } else if (options.restoreCamera) {
    scene.activeCamera = options.restoreCamera;
  } else if (previousActive) {
    scene.activeCamera = previousActive;
  }
  shadows.sync();
}
