import { setFogVolumesVisible } from "./fog-volumes";
import { setDecalsVisible } from "./decal-pass";
import { findSceneReflectionProbes } from "./reflection-probes";
import { sampleSceneWaterFrame } from "./water-mesh";
import { sampleCableFrame } from "./cable-mesh";
import { frameClockMs } from "./frame-clock";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import {
  SNAPSHOT_FLAG_OVERLAY,
  SNAPSHOT_FLAG_VISIBLE,
  type ActorSlot,
} from "@haptic/bridge";
import type { SampledSnapshot } from "./snapshot-sync";
import { invalidateSlotAnimLoad } from "./glb-anim";
import {
  shouldFreezeStaticWorldMatrix,
  unfreezeActorWorldMatrix,
} from "./scene-loader";
import {
  composeActorComponentTransformToRef,
  updateAuthoredCameraTransform,
  updateAuthoredLightTransform,
} from "./scene-illumination";
import {
  updateSceneTilemapAnimations,
  updateSceneTilemapParallax,
} from "./tilemap-mesh";
import { retireBoneAttachments, updateBoneAttachments } from "./bone-attachment";
export { applyAttachToBone } from "./bone-attachment";
import { forgetPlaySlotOrder } from "./play-slot-order";
import { slotKeysOf, type SnapshotSceneBinding } from "./snapshot-binding";
import {
  appliedPlayVisibilityOf,
  isPlaySlotHidden,
  setPlayVisualVisibility,
  sweepWorldOverlayLeftovers,
} from "./snapshot-visibility";
import {
  applyMaterialToActorMeshes,
  disposeMaterialPreparations,
  releaseAllRetainedMaterialOwners,
  releaseRetainedMaterialOwners,
} from "./snapshot-materials";
import {
  hasActorIllumination,
  refreshPlayActiveCamera,
  setPlayLightsHidden,
  snapPlayCameraToPixelGrid,
  updateComponentIllumination,
} from "./snapshot-illumination";
import {
  disposeSpringArmState,
  playSpringArmSlots,
  retireSpringArmLag,
  updatePlaySpringArms,
} from "./snapshot-spring-arms";
import {
  cancelPendingVisualReplacement,
  disposePendingVisualReplacements,
  forgetVisualAssignment,
  forgetVisualAssignments,
} from "./snapshot-component-commands";
import { createPlayVisual } from "./snapshot-visual-factory";
import {
  disposeRejectedAssignments,
  forgetRejectedAssignments,
} from "./snapshot-assign-mesh";

// The Play applier is split by concern; this module keeps the per-frame apply
// and slot lifecycle and re-exports the public names of the others.
export type {
  AssignMeshCommand,
  AssignMeshPart,
  SnapshotSceneBinding,
} from "./snapshot-binding";
export {
  createSnapshotSceneBinding,
  componentIdForPlayMesh,
  playComponentMeshName,
  meshForPlayComponent,
} from "./snapshot-binding";
export {
  applyAssignMaterial,
  applySetMaterialParameter,
  assignedMaterialGuids,
  wantsOverlayUnlitMaterial,
  takesUserInterfaceMaterial,
  applyMaterialToActorMeshes,
} from "./snapshot-materials";
export {
  PLAY_FREE_CAM_NAME,
  resolvePlayGameCamera,
  refreshPlayActiveCamera,
  applyPossessCamera,
} from "./snapshot-illumination";
export {
  isPlayConsoleVizSkipMesh,
  isPlaySlotHidden,
  disposeWorldOverlayLeftovers,
} from "./snapshot-visibility";
export {
  retainAssignMeshComponentTransforms,
  applyComponentTransformsCommand,
  applyOverlayVisualStyleCommand,
  applySpriteLookCommand,
  applyLightCommand,
  firstLightOf,
  applyBackgroundBlurCommand,
  applyText2DAppearCommand,
  applyText2DEffectsPausedCommand,
  applyText2DLetterPosesCommand,
  applyUIControl2DCommand,
  applyPainter2DCommand,
} from "./snapshot-component-commands";
export { createPlayMesh, isPlayHelperMeshKind } from "./snapshot-visual-factory";
export { applyTilemapCellsCommand } from "./tilemap-cells";
export { applyAssignMesh, hideWaitingComponents, rebuildSlotForLoadedClip } from "./snapshot-assign-mesh";

/** Scratch math objects — never allocate per actor per frame. */
const scratchPos = new Vector3();
const scratchScale = new Vector3();
const scratchQuat = new Quaternion();
const scratchComposedPart = { position: new Vector3(), rotation: new Quaternion() };
const scratchBoneSlot: ActorSlot = {
  slotId: 0, flags: 0, position: new Vector3(), rotation: new Quaternion(), scale: new Vector3(),
};

/** Rebuild a Play mesh in `scene` when it was created on the wrong host Scene. */
export function migratePlaySlotVisual(
  scene: Scene,
  binding: SnapshotSceneBinding,
  slotId: number,
): Mesh | null {
  const existing = binding.meshes.get(slotId);
  if (!existing) return null;
  if (existing.getScene() === scene) return existing;
  cancelPendingVisualReplacement(binding, slotId);
  const position = existing.position.clone();
  const rotationQuaternion = existing.rotationQuaternion?.clone();
  const rotation = existing.rotation.clone();
  const scaling = existing.scaling.clone();
  // An origin root's own isVisible is always false; carry the snapshot flag.
  const visible = appliedPlayVisibilityOf(existing) ?? existing.isVisible;
  const metadata = existing.metadata;
  existing.dispose();
  binding.spriteOverlays?.get(slotId)?.dispose();
  binding.spriteOverlays?.delete(slotId);
  invalidateSlotAnimLoad(binding, slotId);
  const rebuilt = createPlayVisual(scene, slotId, binding);
  rebuilt.position.copyFrom(position);
  if (rotationQuaternion) {
    rebuilt.rotationQuaternion = rotationQuaternion;
  } else {
    rebuilt.rotation.copyFrom(rotation);
  }
  rebuilt.scaling.copyFrom(scaling);
  if (metadata && typeof metadata === "object") {
    const identity = { ...metadata };
    for (const key of ["visualBundle", "hapticModelInstance", "hapticModelLoadKey", "disposeModelOnDespawn"]) delete identity[key];
    rebuilt.metadata = { ...identity, ...(rebuilt.metadata ?? {}) };
  }
  binding.meshes.set(slotId, rebuilt);
  applyMaterialToActorMeshes(binding, slotId, rebuilt);
  setPlayVisualVisibility(binding, rebuilt, visible);
  binding.onVisualChanged?.(slotId);
  return rebuilt;
}

export function retirePlaySlot(
  binding: SnapshotSceneBinding,
  slotId: number,
): void {
  forgetPlaySlotOrder(binding, slotId);
  binding.ragdoll?.retire(slotId);
  binding.outlines.delete(slotId);
  binding.deformers.delete(slotId);
  binding.fogVolumes.delete(slotId);
  binding.decals.delete(slotId);
  binding.reflectionProbes.delete(slotId);
  binding.areaLights.get(slotId)?.dispose();
  binding.areaLights.delete(slotId);
  binding.lights2D.get(slotId)?.dispose();
  binding.lights2D.delete(slotId);
  binding.occluders2D.get(slotId)?.dispose();
  binding.occluders2D.delete(slotId);
  forgetRejectedAssignments(binding, slotId);
  cancelPendingVisualReplacement(binding, slotId);
  retireBoneAttachments(binding, slotId);
  retireSpringArmLag(binding, slotId);
  binding.meshes.get(slotId)?.dispose();
  binding.meshes.delete(slotId);
  binding.seenSlots.delete(slotId);
  // The next actor in the slot waits unseen for a row of its own.
  binding.liveSlots.delete(slotId);
  binding.meshKinds.delete(slotId);
  binding.meshAssetGuids.delete(slotId);
  binding.meshParts.delete(slotId);
  binding.meshSorting.delete(slotId);
  binding.staticPoses?.delete(slotId);
  binding.primaryComponentIds.delete(slotId);
  binding.overlayStyles.delete(slotId);
  binding.spriteLooks.delete(slotId);
  binding.tilemapCopies.delete(slotId);
  forgetVisualAssignment(binding, slotId);
  binding.materialAssetGuids.delete(slotId);
  releaseRetainedMaterialOwners(binding, slotId, true);
  for (const key of slotKeysOf(binding.materialParameters, slotId)) {
    binding.materialParameters.delete(key);
    binding.releaseMaterialInstance?.(key);
  }
  binding.spriteOverlays?.get(slotId)?.dispose();
  binding.spriteOverlays?.delete(slotId);
  invalidateSlotAnimLoad(binding, slotId);
  binding.pendingAnimState?.delete(slotId);
  for (const key of slotKeysOf(binding.componentMaterialGuids, slotId)) {
    binding.componentMaterialGuids.delete(key);
  }
  binding.illuminatedSlots.delete(slotId);
  binding.lightProps.delete(slotId);
  binding.cameraProps.delete(slotId);
  binding.skyboxProps.delete(slotId);
  binding.text3dProps.delete(slotId);
  binding.text2dProps.delete(slotId);
  binding.heldText2DEffects.delete(slotId);
  binding.overlayPanelProps.delete(slotId);
  binding.lights.get(slotId)?.dispose();
  binding.lights.delete(slotId);
  binding.cameras.get(slotId)?.dispose();
  binding.cameras.delete(slotId);
  if (binding.possessedCameraSlotId === slotId) {
    binding.possessedCameraSlotId = null;
    binding.possessedCameraComponentId = undefined;
  }
  binding.onVisualChanged?.(slotId);
}

/**
 * Retires the slot a despawn command names. The snapshot the view holds was taken before the command, and a frame can
 * apply it again before the next one arrives (commands and their tick's snapshot are separate deliveries): its row
 * for the slot is of the actor that left. Until a snapshot past `serial`, the last one written before the command, is
 * received (`notePlaySnapshotReceived`), applying one skips the slot's rows, so that row neither builds a visual for the freed slot nor marks the slot seen. A slot left
 * marked seen would have the next actor to take its id retired by a snapshot that predates it.
 */
export function despawnPlaySlot(binding: SnapshotSceneBinding, slotId: number, serial = 0): void {
  retirePlaySlot(binding, slotId);
  binding.despawnedSlots.set(slotId, serial);
}

/**
 * The view received the snapshot `serial`: the rows of slots freed before it was written are current. One written before
 * a despawn can come after it, as a script removes actors between ticks too and a post sends the last pose written.
 */
export function notePlaySnapshotReceived(binding: SnapshotSceneBinding, serial: number): void {
  for (const [slotId, last] of binding.despawnedSlots) if (last === 0 || serial > last) binding.despawnedSlots.delete(slotId);
}

/** Drop world Play visuals/cameras; overlay compositor slots stay. */
export function retirePlayWorldSlots(binding: SnapshotSceneBinding): void {
  const slots = new Set<number>([
    ...binding.outlines.keys(),
    ...binding.deformers.keys(),
    ...binding.fogVolumes.keys(),
    ...binding.decals.keys(),
    ...binding.reflectionProbes.keys(),
    ...binding.areaLights.keys(),
    ...binding.lights2D.keys(),
    ...binding.occluders2D.keys(),
    ...binding.meshes.keys(),
    ...binding.cameras.keys(),
    ...binding.lights.keys(),
    ...binding.meshKinds.keys(),
  ]);
  for (const slotId of slots) {
    if (binding.isOverlaySlot?.(slotId)) continue;
    retirePlaySlot(binding, slotId);
  }
  // Seen markers for stateless world slots must not survive into the next
  // load generation, where a reused slot id could look retireable.
  for (const slotId of [...binding.seenSlots]) {
    if (!binding.isOverlaySlot?.(slotId)) binding.seenSlots.delete(slotId);
  }
  binding.possessedCameraSlotId = null;
  binding.possessedCameraComponentId = undefined;
}

function snapshotSlotWantsOverlay(
  actor: ActorSlot,
  binding: SnapshotSceneBinding,
): boolean {
  return (
    (actor.flags & SNAPSHOT_FLAG_OVERLAY) === SNAPSHOT_FLAG_OVERLAY ||
    binding.isOverlaySlot?.(actor.slotId) === true
  );
}

/** Resolve ownership and membership before the pose-only pass. */
function reconcileSnapshotVisuals(
  scene: Scene,
  binding: SnapshotSceneBinding,
  snapshot: SampledSnapshot,
): void {
  // `live` ends holding exactly the slots this pass found, as if cleared first: found slots are stamped with the pass and
  // the others dropped after the loop (also when a slot throws). Nothing reads it during the loop.
  const live = binding.liveSlots;
  const livePasses = (binding.liveSlotPasses ??= new Map());
  const pass = (binding.liveSlotPass = (binding.liveSlotPass ?? 0) + 1);
  const seen = binding.seenSlots;
  const despawned = binding.despawnedSlots.size > 0 ? binding.despawnedSlots : null;
  const animationScenes = binding.tilemapAnimationScenes ??= new Set();
  animationScenes.clear();
  animationScenes.add(scene);
  const count = snapshot.actorCount ?? snapshot.actors.length;
  binding.snapshotMeshes.length = count;
  // World copies of all overlay slots are dropped in one pass, when one can
  // exist (`sweepWorldOverlayLeftovers`). It also runs when a later slot
  // throws, so earlier slots keep their per-slot cleanup. The binding's set is
  // reused like `live`: stamped here, pruned to this pass's slots before the sweep.
  const overlaySlots = (binding.overlaySlots ??= new Set());
  const overlayPasses = (binding.overlaySlotPasses ??= new Map());
  let movedOrHid = false;
  let completed = false;
  try {
    for (let i = 0; i < count; i++) {
      const actor = snapshot.actors[i]!;
      binding.snapshotMeshes[i] = null;
      // The row of an actor a command despawned after this snapshot was taken (`despawnPlaySlot`).
      if (despawned?.has(actor.slotId)) continue;
      livePasses.set(actor.slotId, pass);
      if (!live.has(actor.slotId)) live.add(actor.slotId);
      const wantsOverlay = snapshotSlotWantsOverlay(actor, binding);
      const overlayScene = binding.sceneForSlot?.(actor.slotId) ?? null;
      if (wantsOverlay && !overlayScene) {
        seen.add(actor.slotId);
        // Until its layer is live, a world copy must not keep drawing at its
        // last pose; migration restores it once the layer Scene exists.
        const waiting = binding.meshes.get(actor.slotId);
        if (waiting?.getScene() === scene) setPlayVisualVisibility(binding, waiting, false);
        movedOrHid = true;
        continue;
      }
      const hostScene = wantsOverlay ? overlayScene : scene;
      if (!hostScene) continue;
      animationScenes.add(hostScene);
      let mesh = binding.meshes.get(actor.slotId) ?? null;
      if (mesh && mesh.getScene() !== hostScene) {
        movedOrHid = true;
        mesh = migratePlaySlotVisual(hostScene, binding, actor.slotId);
      }
      if (!mesh) {
        mesh = createPlayVisual(hostScene, actor.slotId, binding);
        binding.meshes.set(actor.slotId, mesh);
        applyMaterialToActorMeshes(binding, actor.slotId, mesh);
        binding.onVisualChanged?.(actor.slotId);
      }
      if (wantsOverlay) {
        overlayPasses.set(actor.slotId, pass);
        if (!overlaySlots.has(actor.slotId)) overlaySlots.add(actor.slotId);
      }
      binding.snapshotMeshes[i] = mesh;
      // Seen only once applied: a scene lookup or visual build that throws
      // leaves a command-built visual protected from a stale buffer.
      seen.add(actor.slotId);
    }
    completed = true;
  } finally {
    for (const slotId of live) {
      if (livePasses.get(slotId) === pass) continue;
      live.delete(slotId);
      livePasses.delete(slotId);
    }
    for (const slotId of overlaySlots) {
      if (overlayPasses.get(slotId) === pass) continue;
      overlaySlots.delete(slotId);
      overlayPasses.delete(slotId);
    }
    sweepWorldOverlayLeftovers(scene, binding, overlaySlots.size > 0 ? overlaySlots : undefined, movedOrHid || !completed);
  }
  for (const slotId of binding.meshes.keys()) {
    // A command-built visual not yet seen must survive a stale buffer.
    // Explicit despawn remains the removal path for these unseen slots.
    if (!live.has(slotId) && seen.has(slotId)) retirePlaySlot(binding, slotId);
  }
  binding.reconciledMeshesRevision = binding.meshes.revision;
}

/** True when an incremental dirty-row snapshot can safely bypass full visual reconciliation. */
function canApplyIncrementalSnapshot(
  binding: SnapshotSceneBinding,
  snapshot: SampledSnapshot,
  count: number,
): boolean {
  if (
    snapshot.full !== false ||
    !snapshot.dirtyRows ||
    snapshot.dirtyCount === undefined ||
    binding.despawnedSlots.size > 0 ||
    binding.snapshotMeshes.length !== count ||
    binding.reconciledMeshesRevision !== binding.meshes.revision
  ) {
    return false;
  }
  const overlaySlots = binding.overlaySlots;
  const dirtyRows = snapshot.dirtyRows;
  const dirtyCount = snapshot.dirtyCount;
  for (let d = 0; d < dirtyCount; d++) {
    const row = dirtyRows[d]!;
    if (row >= count) return false;
    const actor = snapshot.actors[row]!;
    const mesh = binding.snapshotMeshes[row];
    if (!mesh || mesh.isDisposed()) return false;
    const wantsOverlay = snapshotSlotWantsOverlay(actor, binding);
    const wasOverlay = overlaySlots?.has(actor.slotId) === true;
    if (wantsOverlay !== wasOverlay) return false;
  }
  return true;
}

/** Apply a sample without changing caller-owned global Babylon flags. */
export function applySnapshotToScene(
  scene: Scene,
  binding: SnapshotSceneBinding,
  snapshot: SampledSnapshot,
): void {
  // Play samples the latest snapshot, so cables and water pair with its frame alone.
  sampleCableFrame(scene, snapshot.frameId);
  sampleSceneWaterFrame(scene, snapshot.frameId);
  const count = snapshot.actorCount ?? snapshot.actors.length;
  const incremental = canApplyIncrementalSnapshot(binding, snapshot, count);
  if (!incremental) reconcileSnapshotVisuals(scene, binding, snapshot);
  // Lights and cameras follow their helpers (after this loop); one that no helper on its slot's root drives is posed from
  // its actor row here. Play builds each with a helper, so there is usually none and no actor looks one up; likewise
  // fog volumes and slot light groups.
  const unheldIllumination = unheldIlluminationSlots(binding);
  const hasUnheldIllumination = unheldIllumination.size > 0;
  const hasFogVolumes = binding.fogVolumes.size > 0;
  const hasDecals = binding.decals.size > 0;
  const hasProbes = binding.reflectionProbes.size > 0;
  const hasSlotLightGroups = binding.areaLights.size > 0 || binding.lights2D.size > 0 || binding.occluders2D.size > 0;
  const iterCount = incremental ? snapshot.dirtyCount! : count;
  const dirtyRows = incremental ? snapshot.dirtyRows! : null;
  for (let idx = 0; idx < iterCount; idx++) {
    const i = dirtyRows ? dirtyRows[idx]! : idx;
    const actor = snapshot.actors[i]!;
    const mesh = binding.snapshotMeshes[i];
    if (!mesh) continue;
    writeActorTransform(mesh, actor);
    if (binding.staticActors) noteStaticPose(binding, binding.staticActors, actor);
    const visible = (actor.flags & SNAPSHOT_FLAG_VISIBLE) === SNAPSHOT_FLAG_VISIBLE;
    const fogVolumes = hasFogVolumes ? binding.fogVolumes.get(actor.slotId) : undefined;
    if (fogVolumes) setFogVolumesVisible(scene, fogVolumes.actorId, visible);
    const decals = hasDecals ? binding.decals.get(actor.slotId) : undefined;
    if (decals) setDecalsVisible(scene, decals.actorId, visible);
    const probes = hasProbes ? binding.reflectionProbes.get(actor.slotId) : undefined;
    if (probes) findSceneReflectionProbes(scene)?.setVisible(probes.actorId, visible);
    if (hasSlotLightGroups) {
      const areaLights = binding.areaLights.get(actor.slotId);
      areaLights?.setWorld(mesh.getWorldMatrix());
      areaLights?.setHidden(!visible);
      const lights2D = binding.lights2D.get(actor.slotId);
      lights2D?.setWorld(mesh.getWorldMatrix());
      lights2D?.setHidden(!visible);
      const occluders = binding.occluders2D.get(actor.slotId);
      occluders?.setWorld(mesh.getWorldMatrix());
      occluders?.setHidden(!visible);
    }
    setPlayVisualVisibility(binding, mesh, visible);
    if (!hasUnheldIllumination || !unheldIllumination.has(actor.slotId)) continue;
    const light = binding.lights.get(actor.slotId);
    const camera = binding.cameras.get(actor.slotId);
    if (light) {
      const composed = composeSlotPartTransform(actor, binding, actor.slotId);
      updateAuthoredLightTransform(
        light,
        composed.position,
        composed.rotation,
      );
    }
    if (camera) {
      const composed = composeSlotPartTransform(actor, binding, actor.slotId);
      updateAuthoredCameraTransform(
        camera,
        composed.position,
        composed.rotation,
      );
    }
  }
  updateHostClockPoses(binding);
  for (const slotId of binding.illuminatedSlots) {
    const root = binding.meshes.get(slotId);
    if (!root) continue;
    updateComponentIllumination(root);
    setPlayLightsHidden(root, isPlaySlotHidden(binding, slotId));
  }
  refreshPlayActiveCamera(scene, binding);
  updateCameraDependentPasses(scene, binding);
  for (const animationScene of binding.tilemapAnimationScenes ?? []) {
    updateSceneTilemapAnimations(animationScene, binding.tilemapAnimationTimeMs ?? 0);
  }
}

const scratchUnheldIllumination = new Set<number>();

/**
 * The slots whose light or camera no helper on the slot's root drives (`hasActorIllumination`), in one reused set. Only
 * the slots with a light or camera are checked, not every actor.
 */
function unheldIlluminationSlots(binding: SnapshotSceneBinding): Set<number> {
  const unheld = scratchUnheldIllumination;
  unheld.clear();
  for (const slotId of binding.lights.keys()) {
    const root = binding.meshes.get(slotId);
    if (root && !hasActorIllumination(root)) unheld.add(slotId);
  }
  for (const slotId of binding.cameras.keys()) {
    const root = binding.meshes.get(slotId);
    if (root && !hasActorIllumination(root)) unheld.add(slotId);
  }
  return unheld;
}

/** Whether the binding holds poses that move on the host's clock between snapshots (`applyHostClockPoses`). */
export function hasHostClockPoses(binding: SnapshotSceneBinding): boolean {
  return binding.boneAttachments.size > 0 || playSpringArmSlots(binding).size > 0;
}

/**
 * Re-pose, from the applied snapshot, what moves on the host's clock rather than with the pose: bone attachments (Babylon
 * animates bones on wall time) and the lights and cameras they carry, spring-arm lag (stepped on wall time) and the
 * cameras at its sockets, those actors' component lights and cameras, and the camera-dependent passes after them.
 * Everything else an apply wrote follows the snapshot alone and stays as written.
 */
export function applyHostClockPoses(scene: Scene, binding: SnapshotSceneBinding): void {
  updateHostClockPoses(binding);
  for (const slotId of binding.boneAttachments.keys()) {
    const root = binding.meshes.get(slotId);
    if (root) updateComponentIllumination(root);
  }
  for (const slotId of playSpringArmSlots(binding)) {
    const root = binding.boneAttachments.has(slotId) ? undefined : binding.meshes.get(slotId);
    if (root) updateComponentIllumination(root);
  }
  updateCameraDependentPasses(scene, binding);
}

/** Runs after every snapshot TRS write, so attachments follow moved parents and spring arms their moved roots. */
function updateHostClockPoses(binding: SnapshotSceneBinding): void {
  updateBoneAttachments(binding);
  for (const [slotId, attachment] of binding.boneAttachments) {
    if (!attachment.applied) continue;
    binding.areaLights.get(slotId)?.setWorld(attachment.world);
    binding.lights2D.get(slotId)?.setWorld(attachment.world);
    binding.occluders2D.get(slotId)?.setWorld(attachment.world);
  }
  for (const [slotId, attachment] of binding.boneAttachments) {
    if (!attachment.applied) continue;
    const root = binding.meshes.get(slotId);
    if (root && hasActorIllumination(root)) continue;
    const light = binding.lights.get(slotId);
    const camera = binding.cameras.get(slotId);
    if (!light && !camera) continue;
    attachment.world.decompose(
      scratchBoneSlot.scale as Vector3,
      scratchBoneSlot.rotation as Quaternion,
      scratchBoneSlot.position as Vector3,
    );
    const composed = composeSlotPartTransform(scratchBoneSlot, binding, slotId);
    if (light) updateAuthoredLightTransform(light, composed.position, composed.rotation);
    if (camera) updateAuthoredCameraTransform(camera, composed.position, composed.rotation);
  }
  // The frame's time, not performance.now(): lag steps by the time between the frames that show it.
  updatePlaySpringArms(binding, frameClockMs());
}

/**
 * Camera-dependent passes wait for every camera pose, including later slots
 * and bone attachments, and for this snapshot's active camera.
 */
function updateCameraDependentPasses(scene: Scene, binding: SnapshotSceneBinding): void {
  snapPlayCameraToPixelGrid(scene, binding);
  // Only the world Scene: overlay slots skip world-camera parallax.
  const activeCamera = scene.activeCamera;
  if (activeCamera) updateSceneTilemapParallax(scene, activeCamera.position);
}

export function disposeSnapshotBinding(binding: SnapshotSceneBinding): void {
  binding.ragdoll?.dispose();
  binding.outlines.clear();
  binding.deformers.clear();
  binding.fogVolumes.clear();
  binding.decals.clear();
  binding.reflectionProbes.clear();
  binding.onVisualChanged = undefined;
  disposePendingVisualReplacements(binding);
  disposeMaterialPreparations(binding);
  disposeRejectedAssignments(binding);
  binding.tilemapAnimationScenes?.clear();
  binding.boneAttachments.clear();
  disposeSpringArmState(binding);
  for (const mesh of binding.meshes.values()) {
    mesh.dispose();
  }
  for (const overlay of binding.spriteOverlays?.values() ?? []) {
    overlay.dispose();
  }
  for (const slotId of [...(binding.slotPoseClips?.keys() ?? [])]) {
    invalidateSlotAnimLoad(binding, slotId);
  }
  for (const light of binding.lights.values()) light.dispose();
  for (const group of binding.areaLights.values()) group.dispose();
  binding.areaLights.clear();
  for (const group of binding.lights2D.values()) group.dispose();
  binding.lights2D.clear();
  for (const group of binding.occluders2D.values()) group.dispose();
  binding.occluders2D.clear();
  for (const camera of binding.cameras.values()) camera.dispose();
  binding.meshes.clear();
  binding.staticPoses?.clear();
  binding.liveSlots.clear();
  binding.liveSlotPasses?.clear();
  binding.overlaySlots?.clear();
  binding.overlaySlotPasses?.clear();
  binding.snapshotMeshes.length = 0;
  binding.seenSlots.clear();
  binding.despawnedSlots.clear();
  binding.spriteOverlays?.clear();
  binding.slotPoseClips?.clear();
  binding.pendingAnimState?.clear();
  releaseAllRetainedMaterialOwners(binding);
  for (const key of binding.materialParameters.keys()) binding.releaseMaterialInstance?.(key);
  binding.materialParameters.clear();
  binding.componentMaterialGuids.clear();
  binding.materialAssetGuids.clear();
  binding.slotAnimLoads?.clear();
  binding.slotAnimEpoch?.clear();
  binding.lights.clear();
  binding.cameras.clear();
  binding.illuminatedSlots.clear();
  binding.lightProps.clear();
  binding.cameraProps.clear();
  binding.meshKinds.clear();
  binding.meshAssetGuids.clear();
  binding.meshParts.clear();
  binding.meshSorting.clear();
  binding.primaryComponentIds.clear();
  binding.overlayStyles.clear();
  binding.spriteLooks.clear();
  binding.tilemapCopies.clear();
  forgetVisualAssignments(binding);
  binding.possessedCameraSlotId = null;
  binding.possessedCameraComponentId = undefined;
}

function composeSlotPartTransform(
  actor: ActorSlot,
  binding: SnapshotSceneBinding,
  slotId: number,
): {
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
} {
  const part = binding.meshParts.get(slotId)?.[0];
  if (!part) {
    scratchComposedPart.position.copyFromFloats(actor.position.x, actor.position.y, actor.position.z);
    scratchComposedPart.rotation.copyFromFloats(actor.rotation.x, actor.rotation.y, actor.rotation.z, actor.rotation.w);
    return scratchComposedPart;
  }
  composeActorComponentTransformToRef(
    actor,
    part,
    scratchComposedPart.position,
    scratchComposedPart.rotation,
  );
  return scratchComposedPart;
}

/**
 * True when writing `actor` would leave `mesh` as it is: its local TRS equals the row (`===`, so NaN always writes),
 * its world matrix was computed from that TRS (`isSynchronized`: no TRS, parent or pivot change since), and it is
 * frozen exactly when the write would freeze it. A visual that copied its predecessor's TRS (a migration, a staged
 * replacement) has not computed or frozen it yet, so it still takes its first write.
 */
function holdsActorTransform(mesh: Mesh, actor: ActorSlot): boolean {
  const rotation = mesh.rotationQuaternion;
  return mesh.position.x === actor.position.x && mesh.position.y === actor.position.y && mesh.position.z === actor.position.z
    && mesh.scaling.x === actor.scale.x && mesh.scaling.y === actor.scale.y && mesh.scaling.z === actor.scale.z
    && rotation?.x === actor.rotation.x && rotation.y === actor.rotation.y && rotation.z === actor.rotation.z
    && rotation.w === actor.rotation.w
    && mesh.isSynchronized()
    && mesh.isWorldMatrixFrozen === shouldFreezeStaticWorldMatrix(mesh);
}

/**
 * Keeps where a static actor's first row placed it, and that a later row moved it: a Mirror that draws only the actors
 * that move draws it from then on, whenever it is first looked at. A row's position carries more than 32 bits
 * (`readActorSlotInto`), and a still actor's rows are the same numbers each time.
 */
function noteStaticPose(binding: SnapshotSceneBinding, statics: ReadonlySet<string>, actor: ActorSlot): void {
  const poses = binding.staticPoses ??= new Map();
  const rest = poses.get(actor.slotId);
  if (rest === null) return;
  const { position, rotation, scale } = actor;
  if (rest) {
    if (rest[0] !== position.x || rest[1] !== position.y || rest[2] !== position.z || rest[3] !== rotation.x || rest[4] !== rotation.y ||
      rest[5] !== rotation.z || rest[6] !== rotation.w || rest[7] !== scale.x || rest[8] !== scale.y || rest[9] !== scale.z) poses.set(actor.slotId, null);
    return;
  }
  const guid = binding.meshSorting.get(actor.slotId)?.actorGuid;
  if (!guid) return;
  poses.set(actor.slotId, statics.has(guid)
    ? Float64Array.of(position.x, position.y, position.z, rotation.x, rotation.y, rotation.z, rotation.w, scale.x, scale.y, scale.z) : null);
}

function writeActorTransform(mesh: Mesh, actor: ActorSlot): void {
  // Babylon's setters mark the node dirty whatever the value, so an unchanged row writes nothing.
  if (holdsActorTransform(mesh, actor)) return;
  scratchPos.set(actor.position.x, actor.position.y, actor.position.z);
  scratchScale.set(actor.scale.x, actor.scale.y, actor.scale.z);
  scratchQuat.set(
    actor.rotation.x,
    actor.rotation.y,
    actor.rotation.z,
    actor.rotation.w,
  );
  // Keep local TRS in sync for gizmos / picking later.
  mesh.position.copyFrom(scratchPos);
  mesh.rotationQuaternion = mesh.rotationQuaternion ?? new Quaternion();
  mesh.rotationQuaternion.copyFrom(scratchQuat);
  mesh.scaling.copyFrom(scratchScale);
  // No shared Matrix argument: Babylon caches an independent world matrix for
  // every actor slot. Sharing the scratch matrix collapses all rendered meshes.
  // It also lifts any freeze and recomputes once from the TRS written above.
  if (shouldFreezeStaticWorldMatrix(mesh)) {
    mesh.freezeWorldMatrix();
  } else {
    if (mesh.isWorldMatrixFrozen) unfreezeActorWorldMatrix(mesh);
    // Update off-screen casters too: active-mesh evaluation does not necessarily
    // visit them before the shadow hierarchy is queried. Forced: the TRS above changed, but Babylon skips a node it
    // already computed during the current render id, and the last frame's id is still current between frames. The
    // frame then finds it synchronized, and readers of the render change journal (a Scene Layer's depth fit) hear the
    // move before the frame that draws it.
    mesh.computeWorldMatrix(true);
  }
}
