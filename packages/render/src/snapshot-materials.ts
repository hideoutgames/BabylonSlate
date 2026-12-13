import { pooledLeafOf, setDrawnMaterial } from "./pooled-visuals";
import { isPoolMember } from "./instance-pool";
import { everyInstanceParameter, setMeshInstanceParameters } from "./instance-parameters";
import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { CommandMessage, MaterialParameterValue } from "@haptic/bridge";
import { applyMaterialBounds } from "./material-bounds";
import { restoreAlbedoMaterial } from "./mesh-assets";
import { applyModelMaterialSlots } from "./model-preview";
import { isTilemapChunkMesh } from "./tilemap-mesh";
import { acceptsUserInterfaceMaterial } from "./user-interface-material";
import { ejectPlaySprite } from "./anim-apply";
import {
  componentIdForPlayMesh,
  isMesh,
  slotKeysOf,
  type SceneNode,
  type SnapshotSceneBinding,
} from "./snapshot-binding";

/**
 * Apply an assigned Material to a spawned actor.
 *
 * Multipart actors keep one mesh per visual component, so a whole-actor
 * assignment walks the descendants while a component assignment targets the
 * one named mesh.
 */
export function applyAssignMaterial(
  scene: Scene,
  binding: SnapshotSceneBinding,
  command: Extract<CommandMessage, { type: "assignMaterial" }>,
): void {
  void scene;
  const componentId = command.componentId ?? null;
  const instanceKey = materialInstanceKey(command.slotId, componentId);
  const previous = componentId
    ? binding.componentMaterialGuids.get(instanceKey)
    : binding.materialAssetGuids.get(command.slotId);
  const restart = pendingMaterialPreparations.get(binding)?.get(command.slotId);
  let provisionalGuid: string | undefined;
  if (previous !== command.materialAssetGuid) {
    const privateGuid = binding.materialParameters.get(instanceKey)?.materialAssetGuid;
    if (restart) {
      // Keep the actual predecessor owner; a superseded candidate's different
      // GUID can retire after its native users have been cancelled below.
      if (privateGuid && retainedMaterialOwners.get(binding)?.get(command.slotId)?.get(instanceKey) !== privateGuid) provisionalGuid = privateGuid;
    } else binding.releaseMaterialInstance?.(instanceKey);
    binding.materialParameters.delete(instanceKey);
  }
  if (componentId) {
    binding.componentMaterialGuids.set(
      `${command.slotId}|${componentId}`,
      command.materialAssetGuid,
    );
  } else {
    binding.materialAssetGuids.set(command.slotId, command.materialAssetGuid);
  }
  if (restart) {
    try { restart(); } finally {
      if (provisionalGuid) binding.releaseMaterialInstance?.(instanceKey, provisionalGuid);
    }
    return;
  }
  const root = binding.meshes.get(command.slotId);
  if (!root) return;
  // An empty id records a whole-actor assignment above, so it is not scoped.
  applyMaterialToActorMeshes(binding, command.slotId, root, componentId || undefined);
}

function materialInstanceKey(
  slotId: number,
  componentId?: string | null,
): string {
  return `${slotId}|${componentId ?? ""}`;
}

function assignedMaterialGuid(
  binding: SnapshotSceneBinding,
  slotId: number,
  componentId: string | null | undefined,
): string | null | undefined {
  const key = materialInstanceKey(slotId, componentId);
  return componentId && binding.componentMaterialGuids.has(key)
    ? binding.componentMaterialGuids.get(key)
    : binding.materialAssetGuids.get(slotId);
}

/** Runtime commands only mutate the captured material assignment on the target component. */
export function applySetMaterialParameter(
  binding: SnapshotSceneBinding,
  command: Extract<CommandMessage, { type: "setMaterialParameter" }>,
): void {
  const key = materialInstanceKey(command.slotId, command.componentId);
  const primaryId = binding.primaryComponentIds.get(command.slotId);
  const parts = binding.meshParts.get(command.slotId);
  if (command.componentId && (primaryId || parts?.length)) {
    if (
      command.componentId !== primaryId &&
      !parts?.some((part) => part.componentId === command.componentId)
    )
      return;
  }
  const assignedGuid = assignedMaterialGuid(
    binding,
    command.slotId,
    command.componentId,
  );
  if (assignedGuid !== command.materialAssetGuid) return;
  if (
    binding.validateMaterialParameter?.(
      command.materialAssetGuid,
      command.parameterName,
      command.parameter,
    ) === false
  )
    return;
  let parameters = binding.materialParameters.get(key);
  if (!parameters) {
    parameters = {
      materialAssetGuid: command.materialAssetGuid,
      values: new Map(),
    };
    binding.materialParameters.set(key, parameters);
  }
  // Before this write: whether the target already had values, and so possibly a Material of its own.
  const hadValues = parameters.values.size > 0;
  parameters.values.set(command.parameterName, command.parameter);
  const restart = pendingMaterialPreparations.get(binding)?.get(command.slotId);
  if (restart) { restart(); return; }
  const root = binding.meshes.get(command.slotId);
  if (!root) return;
  // A target that already draws a Material of its own takes the value in place: its meshes are bound to that
  // Material, so nothing needs resolving or binding again. A script may write a parameter every tick.
  if (hadValues && binding.setMaterialInstanceParameter?.(command.materialAssetGuid, {
    scene: root.getScene(),
    ...(wantsOverlayUnlitMaterial(binding, command.slotId) ? { unlit: true } : {}),
    instanceKey: key,
  }, command.parameterName, command.parameter)) return;
  // A component's private values reach only its own meshes; an empty id is a whole-actor write.
  applyMaterialToActorMeshes(binding, command.slotId, root, command.componentId || undefined);
}

/** Unique Material guids currently recorded on Play meshes. */
export function assignedMaterialGuids(
  binding: Pick<
    SnapshotSceneBinding,
    "materialAssetGuids" | "componentMaterialGuids"
  >,
): string[] {
  const guids = new Set<string>();
  for (const guid of binding.materialAssetGuids.values()) {
    if (guid) guids.add(guid);
  }
  for (const guid of binding.componentMaterialGuids.values()) {
    if (guid) guids.add(guid);
  }
  return [...guids].sort();
}

/** Re-apply the recorded assignment after a mesh is created or rebuilt. */
export function applyLoadedModelMaterials(
  binding: SnapshotSceneBinding,
  slotId: number,
  assetGuid: string,
  root: Mesh,
): void {
  const payload = binding.modelPayloads?.get(assetGuid);
  if (payload) {
    applyModelMaterialSlots(root, payload.materialSlots, (guid) =>
      resolveAssignedMaterial(binding, slotId, root, guid).material,
    );
  }
  applyMaterialToActorMeshes(binding, slotId, root);
}

export function wantsOverlayUnlitMaterial(
  binding: SnapshotSceneBinding,
  slotId: number,
): boolean {
  if (binding.isOverlaySlot?.(slotId) === true) return true;
  switch (binding.meshKinds.get(slotId)) {
    case "2dtexture":
    case "2dmaterial":
    case "2dbutton":
    case "2dpanel":
    case "2dcontrol":
    case "2djoystick":
    case "2dpainter":
    case "2dtext":
    case "2drichtext":
      return true;
    default:
      return false;
  }
}

/**
 * Whether `slotId` is a Scene Layer 2D component that draws only User Interface Materials (2D Material, 2D Button,
 * 2D Panel, a 2D control, 2D Joystick). Any other Material assigned to it is not drawn, as one that does not resolve is not.
 */
export function takesUserInterfaceMaterial(
  binding: Pick<SnapshotSceneBinding, "meshKinds">,
  slotId: number,
): boolean {
  switch (binding.meshKinds.get(slotId)) {
    case "2dmaterial":
    case "2dbutton":
    case "2dpanel":
    case "2dcontrol":
    case "2djoystick":
      return true;
    default:
      return false;
  }
}

/** The parameter values recorded for `slotId`'s component (or its actor) drawn with `guid`, and their instance key. */
function assignedParameters(binding: SnapshotSceneBinding, slotId: number, componentId: string | null, guid: string) {
  let instanceKey = materialInstanceKey(slotId, componentId);
  let parameters = binding.materialParameters.get(instanceKey);
  if (!parameters && !binding.componentMaterialGuids.has(instanceKey)) {
    instanceKey = materialInstanceKey(slotId);
    parameters = binding.materialParameters.get(instanceKey);
  }
  return { instanceKey, values: parameters?.materialAssetGuid === guid ? parameters.values : undefined };
}

/**
 * The Material `root`'s component draws with `guid`, and the values its meshes carry of their own: values only of
 * per-instance parameters keep the shared Material and go to each mesh's instance buffer, so the actor still draws
 * in its group; any other value gives it a Material of its own, as before.
 */
function resolveAssignedMaterial(
  binding: SnapshotSceneBinding,
  slotId: number,
  root: Mesh,
  guid: string,
  componentId: string | null = componentIdForPlayMesh(root, slotId, binding),
): { material: Material | null; instanceValues?: ReadonlyMap<string, MaterialParameterValue> } {
  const host = root.getScene();
  const overlay = wantsOverlayUnlitMaterial(binding, slotId);
  const { instanceKey, values } = assignedParameters(binding, slotId, componentId, guid);
  const resolve = (instance?: boolean) => binding.resolveMaterial?.(guid, {
    scene: host,
    ...(overlay ? { unlit: true } : {}),
    ...(instance && values ? { instanceKey, parameters: values } : {}),
  }) ?? null;
  if (values?.size) {
    const shared = resolve();
    if (shared && everyInstanceParameter(shared, values.keys())) return { material: shared, instanceValues: values };
  }
  return { material: resolve(true) };
}

/**
 * Bind the recorded Materials to every mesh of a slot's visual. `onlyComponentId`
 * limits the pass to that component's meshes (including imported children and
 * any added after realization, which are found by the walk): a component's own
 * assignment cannot change what another component's meshes resolve to, so the
 * other meshes are not re-resolved.
 */
export function applyMaterialToActorMeshes(
  binding: SnapshotSceneBinding,
  slotId: number,
  root: Mesh,
  onlyComponentId?: string,
): void {
  // A static model's pooled leaves draw with what is assigned to them (`setDrawnMaterial`); a pooled primitive's leaf
  // follows its root.
  const targets: AbstractMesh[] = [root, ...root.getChildMeshes().filter((mesh) => isMesh(mesh) ||
    (isPoolMember(mesh) && (!mesh.parent || pooledLeafOf(mesh.parent as AbstractMesh) !== mesh)))];
  const components = new Map<SceneNode, string | null>();
  const userInterface = takesUserInterfaceMaterial(binding, slotId);
  for (const target of targets) {
    // Text Materials are composed with glyph coverage by the text builder.
    if (target.metadata?.text2d || target.metadata?.text2dGlyph) continue;
    if (isTilemapChunkMesh(target)) continue;
    const componentId = componentIdForPlayMesh(target, slotId, binding, components);
    if (onlyComponentId !== undefined && componentId !== onlyComponentId) continue;
    const guid = assignedMaterialGuid(binding, slotId, componentId);
    if (guid === null) {
      if (!restoreAlbedoMaterial(target)) setDrawnMaterial(target, null);
      continue;
    }
    if (!guid) continue;
    const { material, instanceValues } = resolveAssignedMaterial(
      binding,
      slotId,
      root,
      guid,
      componentId,
    );
    // A 2D component's surfaces draw only a User Interface Material; any other is not drawn, as a missing one is not.
    if (material && (!userInterface || acceptsUserInterfaceMaterial(material))) {
      // A custom Material override promotes a batched sprite to a standalone quad mesh in place; its new crossfade
      // overlay draws with the Material too, as an unbatched sprite's does.
      if (ejectPlaySprite(binding, slotId, target)) {
        const overlay = binding.spriteOverlays?.get(slotId);
        if (overlay?.parent === target && !targets.includes(overlay)) targets.push(overlay);
      }
      // A Material no pool group can draw (World Position Offset pads its bounds) gives the visual a mesh of its own.
      const drawn = setDrawnMaterial(target, material);
      if (!target.isDisposed()) applyMaterialBounds(target);
      if (drawn !== target) applyMaterialBounds(drawn);
      // What draws (a pooled leaf, a model's member, a mesh of its own) carries the component's per-instance values,
      // or the Material's once they clear.
      const holder = pooledLeafOf(drawn) ?? drawn;
      if (holder.getTotalVertices() > 0) setMeshInstanceParameters(holder, material, instanceValues);
    }
  }
}

// A material command supersedes preparation for the exact pending visual, not
// the already published model generation or another incarnation of this slot.
const pendingMaterialPreparations = new WeakMap<SnapshotSceneBinding, Map<number, () => void>>();

/** The binding's stored map (created on first use) of slot preparations that material commands restart. */
export function materialPreparationRestarts(binding: SnapshotSceneBinding): Map<number, () => void> {
  const refreshes = pendingMaterialPreparations.get(binding) ?? new Map<number, () => void>();
  pendingMaterialPreparations.set(binding, refreshes);
  return refreshes;
}

export function forgetMaterialPreparation(binding: SnapshotSceneBinding, slotId: number): void {
  pendingMaterialPreparations.get(binding)?.delete(slotId);
}

export function disposeMaterialPreparations(binding: SnapshotSceneBinding): void {
  pendingMaterialPreparations.delete(binding);
}

const retainedMaterialOwners = new WeakMap<SnapshotSceneBinding, Map<number, Map<string, string>>>();

export function retainWorkingMaterialOwners(binding: SnapshotSceneBinding, slotId: number, hasPredecessor = true): void {
  const slots = retainedMaterialOwners.get(binding) ?? new Map<number, Map<string, string>>();
  retainedMaterialOwners.set(binding, slots);
  if (slots.has(slotId)) return;
  slots.set(slotId, new Map(hasPredecessor ? [...slotKeysOf(binding.materialParameters, slotId)]
    .map((key) => [key, binding.materialParameters.get(key)!.materialAssetGuid]) : []));
}

export function releaseRetainedMaterialOwners(binding: SnapshotSceneBinding, slotId: number, retiringSlot = false): void {
  const slots = retainedMaterialOwners.get(binding);
  const owners = slots?.get(slotId);
  for (const [key, guid] of owners ?? []) {
    const current = binding.materialParameters.get(key);
    if (retiringSlot) {
      // Ordinary parameter-owner teardown below releases all GUIDs for this key.
      if (!current) binding.releaseMaterialInstance?.(key);
    } else if (current?.materialAssetGuid !== guid) binding.releaseMaterialInstance?.(key, guid);
  }
  slots?.delete(slotId);
  if (!slots?.size) retainedMaterialOwners.delete(binding);
}

/** Whether a superseded replacement left material owners retained for the slot. */
export function hasRetainedMaterialOwners(binding: SnapshotSceneBinding, slotId: number): boolean {
  return retainedMaterialOwners.get(binding)?.has(slotId) === true;
}

/** Binding teardown: release every slot's retained owners as a retiring slot. */
export function releaseAllRetainedMaterialOwners(binding: SnapshotSceneBinding): void {
  for (const slotId of retainedMaterialOwners.get(binding)?.keys() ?? []) releaseRetainedMaterialOwners(binding, slotId, true);
}

/** Drop the slot's component Materials and parameters whose component an assignment no longer has. */
export function retireRemovedComponentMaterials(
  binding: SnapshotSceneBinding,
  slotId: number,
  componentIds: ReadonlySet<string> | null,
): void {
  if (!componentIds) return;
  const prefix = `${slotId}|`;
  // Only this slot's keys; the copy keeps iteration stable while the loop deletes.
  const keys = new Set([
    ...slotKeysOf(binding.componentMaterialGuids, slotId),
    ...slotKeysOf(binding.materialParameters, slotId),
  ]);
  for (const key of keys) {
    const id = key.slice(prefix.length);
    if (!id || componentIds.has(id)) continue;
    binding.componentMaterialGuids.delete(key);
    binding.materialParameters.delete(key);
    binding.releaseMaterialInstance?.(key);
    retainedMaterialOwners.get(binding)?.get(slotId)?.delete(key);
  }
}
