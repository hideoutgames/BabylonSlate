import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Geometry } from "@babylonjs/core/Meshes/geometry";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { Scene } from "@babylonjs/core/scene";
import { carryInstanceParameters } from "./instance-parameters";
import { instancingIneligibility, mirrorsWorld, sceneInstancePool, sceneInstancing, type InstanceGeometry } from "./instance-pool";
import { attachTemplateLods, levelBusyGroups, type ModelLodSet } from "./model-lod";
import { animatesOnlyTransform, handOverNode } from "./node-handover";

/** Each Scene's model leaf geometries, by the container geometry their clones share. */
const geometries = new WeakMap<Scene, WeakMap<Geometry, InstanceGeometry>>();

/**
 * The pool geometry of a container mesh: its group sources clone it, sharing its geometry, and each group holds the
 * container (`retain`) so that geometry outlives the instance that first joined it.
 */
function leafGeometry(
  scene: Scene, template: Mesh, retain: () => () => void, sharedLods?: () => Promise<ModelLodSet | null>,
): InstanceGeometry {
  let byGeometry = geometries.get(scene);
  if (!byGeometry) geometries.set(scene, (byGeometry = new WeakMap()));
  const shared = template.geometry!;
  let geometry = byGeometry.get(shared);
  // A Model whose Auto LOD is switched keeps its geometry: later members decide by the switch as it is now.
  if (geometry && !sharedLods) geometry.joined = undefined;
  else if (geometry) geometry.joined ??= levelBusyGroups(template, sharedLods!);
  if (!geometry) {
    geometry = {
      key: `model:${shared.uniqueId}`,
      build: (_scene, name) => {
        const source = template.clone(name, null, true, false);
        source.setEnabled(true);
        source.isVisible = true;
        attachTemplateLods(source, template);
        return source;
      },
      retain,
      joined: sharedLods && levelBusyGroups(template, sharedLods),
    };
    byGeometry.set(shared, geometry);
  }
  return geometry;
}

/**
 * Whether the model mesh `mesh` may draw as a pool member: a visible, rigid mesh whose geometry a container mesh holds,
 * with no skeleton or morphs, and whose animations in `groups` move only its transform (a member's own). Its children
 * move to the member. The rest is `instancingIneligibility`. Auto LOD gives its group's source the levels
 * (`attachModelLods`; for a light mesh, once the group is busy: `levelBusyGroups`).
 */
function poolsLeaf(mesh: AbstractMesh, groups: readonly AnimationGroup[]): mesh is Mesh {
  if (!(mesh instanceof Mesh) || !mesh.geometry || !mesh.isVisible) return false;
  if (mesh.skeleton || mesh.morphTargetManager) return false;
  if (!animatesOnlyTransform(mesh, groups)) return false;
  return instancingIneligibility(mesh, mesh.material) === null;
}

/**
 * Replaces the eligible meshes of a model instance under `root` with members of `root`'s Scene's instance pool, in
 * place: same parent, children, name, transform, flags, metadata, per-instance values and glTF primitive (its Material
 * slot), and the channels of the instance's `animationGroups` that moved the mesh move the member. Returns the members.
 * Only where the Scene pools (`sceneInstancing`).
 */
export function poolModelLeaves(root: AbstractMesh, container: AssetContainer, options: {
  /** Takes a hold on the container for a group (a lease of the cached GLB); returns its release. */
  retain: () => () => void;
  /** The levels of the model's meshes too light for their own, for groups busy enough to share them; none with Auto LOD off. */
  sharedLods?: () => Promise<ModelLodSet | null>;
  /** The instance's animation groups, whose channels target its own nodes. */
  animationGroups?: readonly AnimationGroup[];
}): InstancedMesh[] {
  const scene = root.getScene();
  if (!sceneInstancing(scene)) return [];
  const templates = new Map<Geometry, Mesh>();
  for (const mesh of container.meshes) if (mesh instanceof Mesh && mesh.geometry && !templates.has(mesh.geometry)) templates.set(mesh.geometry, mesh);
  const pool = sceneInstancePool(scene);
  const members: InstancedMesh[] = [];
  const groups = options.animationGroups ?? [];
  for (const leaf of root.getChildMeshes(false)) {
    if (!poolsLeaf(leaf, groups)) continue;
    const template = templates.get(leaf.geometry!);
    if (!template) continue;
    const member = pool.join({
      geometry: leafGeometry(scene, template, options.retain, options.sharedLods),
      material: leaf.material,
      receiveShadows: leaf.receiveShadows,
      renderingGroupId: leaf.renderingGroupId,
      // A glTF model's meshes sit under its handedness root, which mirrors them.
      mirrored: mirrorsWorld(leaf),
    }, leaf.name);
    member.parent = leaf.parent;
    member.position.copyFrom(leaf.position);
    if (leaf.rotationQuaternion) member.rotationQuaternion = leaf.rotationQuaternion.clone();
    else member.rotation.copyFrom(leaf.rotation);
    member.scaling.copyFrom(leaf.scaling);
    member.isPickable = leaf.isPickable;
    member.layerMask = leaf.layerMask;
    member.metadata = leaf.metadata;
    carryInstanceParameters(leaf, member);
    // The glTF primitive record names the leaf's Material slot (`modelMaterialIndexOf`).
    (member as unknown as { _internalMetadata: unknown })._internalMetadata = (leaf as unknown as { _internalMetadata: unknown })._internalMetadata;
    handOverNode(scene, leaf, member, groups);
    leaf.dispose(false, false);
    members.push(member);
  }
  return members;
}
