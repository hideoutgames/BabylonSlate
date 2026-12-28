import type { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import { acquireAuthoredMaterialVariant, type AuthoredMaterialVariant } from "./material-compiler";
import { retireOwnedEffect } from "./owned-effect-retirement";
import { makingSelectionVariants } from "./selection-variants";

type PickVariant = { variant: AuthoredMaterialVariant; meshes: Set<Mesh> };
type PickedMesh = { source: Material; stop: () => void };

/** What the pick pass draws for `mesh`: a batch of instances its source, a mesh with levels of detail any of them. */
function drawnMeshes(mesh: AbstractMesh): Mesh[] {
  const source = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
  if (!(source instanceof Mesh)) return [];
  return [source, ...source.getLODLevels().flatMap((level) => level.mesh ?? [])];
}

/**
 * The Materials the GPU pick pass draws with. A Material the compiler built draws there through its `objectId` variant:
 * the same vertices, opacity and clip without the lighting, textures and fog that only colour the surface, which a pick
 * would compile (a lit program is several times the variant's size) to throw away. Any other Material draws itself.
 *
 * A mesh keeps its variant between taps, so its program stays compiled, until its Material changes or it is disposed. A
 * variant no mesh draws goes at once: its Material may be a retired generation, which waits for it to be released.
 */
export class PickPassMaterials {
  private readonly variants = new Map<Material, PickVariant>();
  private readonly meshes = new Map<Mesh, PickedMesh>();
  private readonly renderPassId: number;

  constructor(renderPassId: number) {
    this.renderPassId = renderPassId;
  }

  /** Has the pass draw each of `picked` with its Material's variant from now on. */
  use(picked: readonly AbstractMesh[]): void {
    for (const mesh of picked) for (const drawn of drawnMeshes(mesh)) this.useFor(drawn);
  }

  dispose(): void {
    for (const mesh of [...this.meshes.keys()]) this.release(mesh);
  }

  private useFor(mesh: Mesh): void {
    // A mesh without a Material draws the Scene's default one. Sub-materials keep their own programs.
    const source = mesh.material ?? (mesh.getScene()._hasDefaultMaterial ? mesh.getScene().defaultMaterial : null);
    if (this.meshes.get(mesh)?.source === source) return;
    this.release(mesh);
    if (!source || source instanceof MultiMaterial || mesh.isDisposed()) return;
    let entry = this.variants.get(source);
    if (!entry) {
      const variant = makingSelectionVariants(mesh.getScene(), () => acquireAuthoredMaterialVariant(source, "objectId"));
      if (!variant) return;
      this.variants.set(source, (entry = { variant, meshes: new Set() }));
    }
    entry.meshes.add(mesh);
    const changed: Observer<AbstractMesh> = mesh.onMaterialChangedObservable.add(() => this.release(mesh));
    const disposed = mesh.onDisposeObservable.add(() => this.release(mesh));
    this.meshes.set(mesh, { source, stop: () => {
      mesh.onMaterialChangedObservable.remove(changed);
      mesh.onDisposeObservable.remove(disposed);
    } });
    mesh.setMaterialForRenderPass(this.renderPassId, entry.variant.compiled.material);
  }

  private release(mesh: Mesh): void {
    const picked = this.meshes.get(mesh);
    if (!picked) return;
    this.meshes.delete(mesh);
    picked.stop();
    const entry = this.variants.get(picked.source)!;
    entry.meshes.delete(mesh);
    // The variant goes only once the pass's draw wrappers have let go of its Effects.
    const retired: Promise<void>[] = [];
    for (const subMesh of mesh.subMeshes ?? []) {
      const wrapper = subMesh._getDrawWrapper(this.renderPassId);
      if (!wrapper) continue;
      subMesh._removeDrawWrapper(this.renderPassId, false);
      if (wrapper.effect) mesh.geometry?._releaseVertexArrayObject(wrapper.effect);
      retired.push(retireOwnedEffect(wrapper.effect, () => wrapper.dispose(true)).released);
    }
    if (!mesh.isDisposed()) mesh.setMaterialForRenderPass(this.renderPassId, undefined);
    if (entry.meshes.size > 0) return;
    this.variants.delete(picked.source);
    void Promise.all(retired).then(() => entry.variant.release()).catch((error: unknown) => {
      console.warn(`[render] A pick Material is retained until native release: ${String(error)}`);
    });
  }
}
