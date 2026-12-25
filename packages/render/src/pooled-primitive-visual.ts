import type { Material } from "@babylonjs/core/Materials/material";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { materialIneligibility, sceneInstancePool, sceneInstancing, type InstanceGeometry } from "./instance-pool";
import { attachTemplateLods, generateModelLods, levelBusyGroups, provideTemplateLods, type ModelLodSet } from "./model-lod";
import { RENDERING_GROUP } from "./sorting";
import { attachPooledLeaf } from "./pooled-visuals";
import { createPrimitiveMesh } from "./scene-component-mesh";
import { occluderShape, registerOccluderShape } from "./view-occlusion";

/** The suffix of a pooled visual's drawn leaf name: `<root name>:drawn`. */
export const POOLED_LEAF_SUFFIX = ":drawn";

/** The primitive kinds a pool group can draw (`createPrimitiveMesh`'s 3D shapes). */
const POOLED_KINDS = new Set(["box", "sphere", "cylinder", "plane", "quad", "ground"]);

const levelled = new WeakSet<Scene>();

/**
 * Turns automatic levels of detail on or off for the pooled primitives `scene` builds from now on (off by default). The
 * editor's Scene viewports and Play turn it on.
 */
export function setScenePrimitiveLods(scene: Scene, enabled: boolean): void {
  if (enabled) levelled.add(scene);
  else levelled.delete(scene);
}

/**
 * Generates `template`'s levels, once per kind for every Scene, and gives them to its group sources, built (`sources`)
 * and to come. Until then members draw at full detail, as do those of a kind too light for levels on its own whose group
 * is not busy enough to share them (`levelBusyGroups`).
 */
async function levelPrimitive(scene: Scene, kind: string, template: Mesh, sources: ReadonlySet<Mesh>): Promise<void> {
  const lods = await generateModelLods({ meshes: [template] }, undefined, `primitive:${kind}`);
  if (scene.isDisposed || template.isDisposed() || !provideTemplateLods(template, lods, sources)) lods.dispose();
  else scene.onDisposeObservable.addOnce(() => lods.dispose());
}

/** The levels of a kind too light for its own, for `levelBusyGroups`. */
async function sharedPrimitiveLods(scene: Scene, kind: string, template: Mesh): Promise<ModelLodSet | null> {
  const lods = await generateModelLods({ meshes: [template] }, undefined, `primitive:${kind}`, undefined, true);
  if (scene.isDisposed) lods.dispose();
  else scene.onDisposeObservable.addOnce(() => lods.dispose());
  return scene.isDisposed ? null : lods;
}

const templates = new WeakMap<Scene, Map<string, InstanceGeometry>>();

/** `scene`'s template geometry of primitive `kind`: one disabled mesh per kind, cloned per group, sharing its geometry. */
function primitiveGeometry(scene: Scene, kind: string): InstanceGeometry {
  let byKind = templates.get(scene);
  if (!byKind) templates.set(scene, (byKind = new Map()));
  let geometry = byKind.get(kind);
  if (!geometry) {
    const template = createPrimitiveMesh(scene, `instanceTemplate:${kind}`, kind);
    template.setEnabled(false);
    template.isPickable = false;
    template.doNotSerialize = true;
    const sources = new Set<Mesh>();
    geometry = {
      key: `primitive:${kind}`,
      build: (targetScene, name) => {
        const source = new Mesh(name, targetScene);
        source.sideOrientation = template.sideOrientation;
        template.geometry?.applyToMesh(source);
        source.setEnabled(true);
        source.isPickable = true;
        // A member occludes as the primitive does (`occluderShape` reads an instance's source): the source itself, hidden,
        // is in no view's list, so it neither occludes nor is occluded.
        registerOccluderShape(source, occluderShape(template) ?? null);
        attachTemplateLods(source, template);
        sources.add(source);
        source.onDisposeObservable.addOnce(() => sources.delete(source));
        return source;
      },
      joined: levelled.has(scene) ? levelBusyGroups(template, () => sharedPrimitiveLods(scene, kind, template)) : undefined,
    };
    byKind.set(kind, geometry);
    if (levelled.has(scene)) void levelPrimitive(scene, kind, template, sources).catch((error: unknown) => {
      if (!scene.isDisposed) console.warn(`[render] A ${kind} primitive draws at full detail: ${String(error)}`);
    });
  }
  return geometry;
}

/**
 * A primitive visual drawn through `scene`'s instance pool, when instancing is on (`setSceneInstancing`) and the kind
 * is one a group draws: a root `Mesh` without geometry named `name` (the slot root or named part, which keeps every
 * transform, flag and record keyed by it) and a pool member at identity under it, `name:drawn`. Null otherwise.
 */
export function createPooledPrimitiveVisual(scene: Scene, name: string, kind: string | null | undefined): Mesh | null {
  if (!kind || !POOLED_KINDS.has(kind) || !sceneInstancing(scene)) return null;
  const root = new Mesh(name, scene);
  const leaf = sceneInstancePool(scene).join(
    { geometry: primitiveGeometry(scene, kind), material: null, receiveShadows: true, renderingGroupId: root.renderingGroupId },
    `${name}${POOLED_LEAF_SUFFIX}`,
  );
  leaf.parent = root;
  attachPooledLeaf(root, leaf);
  return root;
}

/**
 * A member of the group a spawned primitive of `kind` drawn with `material` joins (receiving shadows, in the world
 * rendering group), for a warm-up that stages what Play may spawn: it compiles and draws the group's instanced
 * variants, which a pooled spawn draws with. Null when such a spawn would draw unpooled.
 */
export function joinPooledPrimitiveGroup(scene: Scene, kind: string, material: Material, name: string): InstancedMesh | null {
  if (!POOLED_KINDS.has(kind) || !sceneInstancing(scene)) return null;
  const member = sceneInstancePool(scene).join(
    { geometry: primitiveGeometry(scene, kind), material, receiveShadows: true, renderingGroupId: RENDERING_GROUP.world }, name);
  if (!materialIneligibility(member.sourceMesh, material)) return member;
  // A group that never drew goes with its last member.
  member.dispose();
  return null;
}
