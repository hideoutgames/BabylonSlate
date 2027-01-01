import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SerializedComponent } from "@haptic/core";
import type { MeshAssetContext } from "./mesh-assets";
import { isMaterialFallback } from "./material-fallback";
import { materialDoesNotCompile, ownedMaterialPreparation } from "./material-library";
import { applyMaterialBounds } from "./material-bounds";
import { isPoolMember } from "./instance-pool";
import { pooledLeafOf, setDrawnMaterial } from "./pooled-visuals";
import { everyInstanceParameter, setMeshInstanceParameters } from "./instance-parameters";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import { isColliderVisualTree } from "./collider-visual";

type Request = {
  key: string;
  signature: string;
  material: Material;
  release: () => void;
};
type Owner = {
  active?: Request;
  pending?: Request;
  preparation?: Promise<void>;
  originals: Map<AbstractMesh, Material | null>;
  apply: (material: Material) => void;
  onPublished?: () => void;
};
const owners = new WeakMap<Mesh, Owner>();
let nextInstance = 0;

/** Exact pending texture/compile admission, consumed by the existing scene-load gate. */
export function authoredMaterialInstancePreparation(mesh: Mesh): Promise<void> | undefined {
  return owners.get(mesh)?.preparation;
}

/** Draws `mesh` with `material`: a pooled one through its group, or a mesh of its own where no group can. */
function drawWith(mesh: AbstractMesh, material: Material | null): void {
  const drawn = setDrawnMaterial(mesh, material);
  if (!mesh.isDisposed()) applyMaterialBounds(mesh);
  if (drawn !== mesh) applyMaterialBounds(drawn);
}

function release(owner: Owner): void {
  for (const [mesh, material] of owner.originals) {
    // The active Material can have failed since: the library drew its checkerboard instead.
    if (!mesh.isDisposed() && (mesh.material === owner.active?.material || isMaterialFallback(mesh.material))) {
      drawWith(mesh, material);
    }
  }
  owner.pending?.release();
  owner.active?.release();
  owner.pending = undefined;
  owner.active = undefined;
  owner.preparation = undefined;
}

/**
 * The meshes of `visual` whose Material its saved instance owns: a static model's pooled leaves too, not a pooled
 * primitive's, which follows its root.
 */
function instanceTargets(visual: Mesh): AbstractMesh[] {
  return [visual, ...visual.getChildMeshes().filter((mesh) => mesh instanceof Mesh || (isPoolMember(mesh) && pooledLeafOf(mesh.parent as AbstractMesh) !== mesh))]
    .filter((mesh) => !(mesh instanceof Mesh && mesh.isBlocked) && !isColliderVisualTree(mesh) &&
      // Attached component/actor roots have independent material ownership.
      (mesh === visual || !mesh.name.startsWith("editorActor:") || mesh.name.startsWith(`${visual.name}:`)));
}

/**
 * What draws `visual`'s meshes, which carries its per-instance values: each mesh with vertices of its own, a pooled
 * primitive's leaf and a static model's pooled leaves included, under the same ownership as `instanceTargets`.
 */
function drawnInstanceHolders(visual: Mesh): AbstractMesh[] {
  return [visual, ...visual.getChildMeshes()].filter((mesh) => mesh.getTotalVertices() > 0 &&
    !(mesh instanceof Mesh && mesh.isBlocked) && !isColliderVisualTree(mesh) &&
    (mesh === visual || !mesh.name.startsWith("editorActor:") || mesh.name.startsWith(`${visual.name}:`)));
}

/** The meshes carrying a visual's per-instance values, which draw the Material's again once they clear. */
const instanceValueHolders = new WeakMap<Mesh, AbstractMesh[]>();

function clearInstanceValues(visual: Mesh): void {
  for (const holder of instanceValueHolders.get(visual) ?? []) if (!holder.isDisposed()) setMeshInstanceParameters(holder, holder.material);
  instanceValueHolders.delete(visual);
}

/**
 * Scene-owned persisted overrides. A replacement retains the last valid material
 * until its exact compiler/texture admission succeeds; each visual owns its lease.
 */
export function applyAuthoredMaterialInstance(
  visual: Mesh,
  component: SerializedComponent,
  assets: MeshAssetContext | undefined,
  options: { unlit?: boolean; onPublished?: () => void; apply?: (material: Material) => void } = {},
): void {
  let owner = owners.get(visual);
  const instance = component.materialInstance;
  const guid = component.properties.materialGuid;
  clearInstanceValues(visual);
  if (!instance || typeof guid !== "string" || instance.materialGuid !== guid || !Object.keys(instance.parameters).length) {
    if (owner) { release(owner); owners.delete(visual); }
    return;
  }
  if (!assets?.resolveMaterial || !assets.releaseMaterialInstance)
    throw new Error("Saved material instances require a scene-owned material resolver and release boundary.");
  const resolve = assets.resolveMaterial;
  const releaseInstance = assets.releaseMaterialInstance;
  const parameters = new Map(Object.entries(instance.parameters).sort(([a], [b]) => a.localeCompare(b)));
  const signature = JSON.stringify([guid, options.unlit === true, [...parameters]]);
  // Values only of per-instance parameters keep the shared Material, which the visual already draws: each mesh it
  // draws carries them in its instance buffer, so it still draws in its group.
  const shared = options.apply ? null : resolve(guid, { scene: visual.getScene(), unlit: options.unlit });
  if (shared && everyInstanceParameter(shared, parameters.keys()) &&
    [...parameters].every(([name, value]) => assets.validateMaterialParameter?.(guid, name, value) !== false)) {
    if (owner) { release(owner); owners.delete(visual); }
    const holders = drawnInstanceHolders(visual);
    for (const holder of holders) setMeshInstanceParameters(holder, shared, parameters);
    instanceValueHolders.set(visual, holders);
    return;
  }
  if (!owner) {
    owner = { originals: new Map(), apply: () => {} };
    owners.set(visual, owner);
    const owned = owner;
    visual.onDisposeObservable.addOnce(() => { release(owned); owners.delete(visual); });
  }
  const owned = owner;
  owned.onPublished = options.onPublished;
  const targets = instanceTargets(visual);
  const live = new Set(targets);
  for (const target of owned.originals.keys()) if (!live.has(target)) owned.originals.delete(target);
  for (const target of targets) {
    // The checkerboard of a copy that failed since goes with the copy: it is not what the mesh drew before it.
    if (target.material !== owned.active?.material && target.material !== owned.pending?.material &&
      !(isMaterialFallback(target.material) && owned.originals.has(target)))
      owned.originals.set(target, target.material);
  }
  owned.apply = options.apply ?? ((material) => {
    for (const target of targets) drawWith(target, material);
  });
  if (owned.active?.signature === signature) {
    owned.pending?.release();
    owned.pending = undefined;
    owned.preparation = undefined;
    // Refreshing a changed source graph is still the existing library's job.
    const material = resolve(guid, { scene: visual.getScene(), unlit: options.unlit,
      instanceKey: owned.active.key, parameters });
    if (material) { owned.active.material = material; owned.apply(material); }
    return;
  }
  if (owned.active) owned.apply(owned.active.material);
  if (owned.pending?.signature === signature) return;
  owned.pending?.release();
  owned.pending = undefined;
  const rejected = [...parameters].find(([name, value]) => assets.validateMaterialParameter?.(guid, name, value) === false);
  if (rejected) {
    owned.preparation = Promise.reject(new Error(`Saved material parameter "${rejected[0]}" is not supported by ${guid}.`));
    void owned.preparation.catch(() => {});
    return;
  }
  const key = `authored-material:${++nextInstance}`;
  const material = resolve(guid, { scene: visual.getScene(), unlit: options.unlit, instanceKey: key, parameters });
  if (!material) {
    releaseInstance(key, guid);
    owned.preparation = Promise.reject(new Error(`Saved material instance could not resolve material ${guid}.`));
    void owned.preparation.catch(() => {});
    return;
  }
  const request: Request = { key, signature, material, release: () => releaseInstance(key, guid) };
  owned.pending = request;
  markSceneReadinessDirty(visual.getScene(), "materialInstance");
  const preparation = (ownedMaterialPreparation(material) ?? Promise.resolve([])).then((diagnostics) => {
    if (owned.pending !== request || visual.isDisposed() || visual.getScene().isDisposed) return;
    // One that does not compile draws the library's checkerboard, which the resolver now answers with.
    const fallback = materialDoesNotCompile(diagnostics) ? resolve(guid, { scene: visual.getScene(), unlit: options.unlit, instanceKey: key, parameters }) : null;
    if (isMaterialFallback(fallback)) request.material = fallback!;
    else if (diagnostics.length) throw new Error(diagnostics.map((entry) => entry.message).join("; "));
    const previous = owned.active;
    owned.active = request;
    owned.pending = undefined;
    owned.preparation = undefined;
    owned.apply(request.material);
    previous?.release();
    markSceneReadinessDirty(visual.getScene(), "materialInstance");
    owned.onPublished?.();
  }).catch((error: unknown) => {
    if (owned.pending !== request) return;
    owned.pending = undefined;
    request.release();
    throw error;
  });
  owned.preparation = preparation;
  void preparation.catch((error: unknown) => console.warn(`[render] Saved material instance could not load: ${String(error)}`));
}
