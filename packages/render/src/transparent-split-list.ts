import type { FrameGraphObjectList } from "@babylonjs/core/FrameGraph/frameGraphObjectList";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import type { Scene } from "@babylonjs/core/scene";
import type { LateSurfaces } from "./material-scene-depth";

/** Whether any sub-material of `mesh` draws in the transparent queue (RenderingGroup.dispatch's test). */
function blendsForMesh(mesh: AbstractMesh, scene: Scene): boolean {
  const material = mesh.material ?? scene.defaultMaterial;
  if (material instanceof MultiMaterial) {
    const subMaterials = material.subMaterials;
    for (let index = 0; index < subMaterials.length; index += 1)
      if (subMaterials[index]?.needAlphaBlendingForMesh(mesh)) return true;
    return false;
  }
  return material.needAlphaBlendingForMesh(mesh);
}

/** Whether `mesh` is among the first `count` entries of `list`. */
function listed(list: readonly AbstractMesh[], count: number, mesh: AbstractMesh): boolean {
  for (let index = 0; index < count; index += 1) if (list[index] === mesh) return true;
  return false;
}

export interface TransparentSplitListOptions {
  scene: Scene;
  /** The later pass, whose object list this owns. */
  task: { objectList: FrameGraphObjectList };
  /** The view's Materials that read the scene's depth, which the later pass draws. */
  late?: LateSurfaces;
  /**
   * Also list a mesh faded by its visibility or with vertex alpha whose Material states an opaque or masked mode. That
   * mesh is not in the transparent queue, so the later pass has nothing of it to blend, but it is prepared for that pass.
   */
  listsFadedOpaques?: boolean;
}

/**
 * The object list of a transparent pass split off the main object pass: the frame's culled meshes that blend, those the
 * view's late surfaces add, and the emitters of its particle systems. `WaterSceneCopyGraph` and `DecalSplitGraph` hold one.
 */
export class TransparentSplitList {
  private readonly scene: Scene;
  private readonly task: { objectList: FrameGraphObjectList };
  private readonly late: LateSurfaces | undefined;
  private readonly listsFadedOpaques: boolean;
  private readonly noParticles: IParticleSystem[] = [];
  private readonly meshes: AbstractMesh[] = [];
  private readonly list: FrameGraphObjectList = { meshes: this.meshes, particleSystems: this.noParticles };
  private readonly probeMeshes: AbstractMesh[] = [];
  private readonly probeList: FrameGraphObjectList = { meshes: null, particleSystems: null };
  private probing: FrameGraphObjectList | undefined;

  constructor(options: TransparentSplitListOptions) {
    this.scene = options.scene;
    this.task = options.task;
    this.late = options.late;
    this.listsFadedOpaques = options.listsFadedOpaques === true;
    this.task.objectList = this.list;
  }

  /** Probe with every current candidate: the pass only with those it can draw. */
  beginProbe(all: FrameGraphObjectList): void {
    if (this.probing) return;
    this.probing = this.task.objectList;
    this.probeMeshes.length = this.collect(all.meshes ?? this.scene.meshes, this.probeMeshes);
    this.probeList.meshes = this.probeMeshes;
    this.probeList.particleSystems = all.particleSystems ?? this.noParticles;
    this.task.objectList = this.probeList;
  }

  endProbe(): void {
    const saved = this.probing;
    if (!saved) return;
    this.probing = undefined;
    this.task.objectList = saved;
    this.probeMeshes.length = 0;
    this.probeList.meshes = null;
  }

  /** The list of a frame whose pass runs, from what its cull left (`culled`); allocates nothing. */
  splitFrame(culled: FrameGraphObjectList): void {
    const meshes = culled.meshes ?? this.scene.meshes;
    const list = this.meshes;
    let count = this.collect(meshes, list);
    // Babylon draws a mesh-emitted particle system only while its emitter is
    // in the pass's list (RenderingGroup._renderParticles), so add the culled
    // emitters exactly as the direct path's full culled list holds them.
    const systems = culled.particleSystems ?? this.scene.particleSystems;
    for (let index = 0; index < systems.length; index += 1) {
      const system = systems[index]!;
      const emitter = system.emitter;
      if (!emitter || !("position" in emitter) || !system.isStarted()) continue;
      if (listed(list, count, emitter) || meshes.indexOf(emitter) === -1) continue;
      list[count++] = emitter;
    }
    list.length = count;
    this.list.particleSystems = systems;
  }

  /** Releases the references held for a pass that does not run this frame. */
  clear(): void {
    if (this.meshes.length) this.meshes.length = 0;
  }

  /** Writes the meshes the pass draws from the start of `into`; returns their count. */
  private collect(meshes: readonly AbstractMesh[], into: AbstractMesh[]): number {
    let count = 0;
    for (let index = 0; index < meshes.length; index += 1) {
      const mesh = meshes[index]!;
      if ((this.listsFadedOpaques && (mesh.visibility < 1 || mesh.hasVertexAlpha)) ||
        blendsForMesh(mesh, this.scene) || this.late?.draws(mesh)) into[count++] = mesh;
    }
    return count;
  }
}
