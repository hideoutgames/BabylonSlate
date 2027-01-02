import { UNITS_PER_METRE } from "@haptic/core";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, type Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/core/Rendering/edgesRenderer";
import {
  blockerWorldMatrix,
  navMeshDebugPrimitives,
  readBakedNavMesh,
  withNavigation,
} from "@haptic/navigation";
import type { SerializedActor } from "@haptic/core";
import {
  createNavDebugBlockerMesh,
  type EditorVolumeKind,
} from "./editor-volume";
import { markEditorHelperMesh } from "./helper-mesh";
import { setUnlitMaterial, type UnlitMaterialKey } from "./unlit-material";

/** The bake's walkable fill: translucent from both sides, without fog. */
const NAV_FILL_MATERIAL: UnlitMaterialKey = { textured: false, backFaceCulling: false, fog: false, role: "helper" };
import { RENDERING_GROUP } from "./sorting";

export const NAVMESH_DEBUG_Y_OFFSET = 0.04 * UNITS_PER_METRE;
const NAVMESH_DEBUG_FILL = new Color3(0.18, 0.78, 0.32);
const NAVMESH_DEBUG_EDGE = new Color4(0.06, 0.32, 0.12, 1);

export type NavDebugBlockerPose = {
  id: string;
  kind: EditorVolumeKind;
  /** World matrix of the unit volume in `Matrix.FromArray` order (16 entries). */
  world: readonly number[];
};

/**
 * Each NavMesh Blocker at the world pose the bake carves it, through its parent chain. Play draws only the `static` ones
 * from here: it sends the Dynamic ones where they are (`debugNavBlockers`).
 */
export function navDebugBlockersFromActors(
  actors: readonly SerializedActor[],
  which: "all" | "static" = "all",
): NavDebugBlockerPose[] {
  const poses: NavDebugBlockerPose[] = [];
  let actorsById: Map<string, SerializedActor> | null = null;
  for (const actor of actors) {
    const component = actor.components.find(
      (entry) => entry.classId === "NavMeshBlockerComponent",
    );
    if (!component || (which === "static" && component.properties.dynamic === true)) continue;
    actorsById ??= new Map(actors.map((entry) => [entry.id, entry]));
    poses.push({
      id: actor.id,
      kind: component.properties.kind === "cylinder" ? "cylinder" : "box",
      world: blockerWorldMatrix(actor, actorsById),
    });
  }
  return poses;
}

/** The editor rereads the stored chunk after a save, which yields equal bytes in a new array. */
function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  for (let index = 0; index < a.byteLength; index += 1) if (a[index] !== b[index]) return false;
  return true;
}

/** Each Scene's live navmesh overlay, so Frame Selection on a NavMesh can frame the surface it baked. */
const overlaysByScene = new WeakMap<Scene, NavMeshDebugOverlay>();

/** The world bounds of the navmesh the Scene's overlay draws (its walkable surface), or null when it draws none. */
export function navMeshDebugSurfaceBounds(scene: Scene): { min: Vector3; max: Vector3 } | null {
  const mesh = overlaysByScene.get(scene)?.mesh;
  if (!mesh || mesh.isDisposed() || mesh.getTotalVertices() === 0) return null;
  mesh.computeWorldMatrix(true);
  mesh.refreshBoundingInfo();
  const box = mesh.getBoundingInfo().boundingBox;
  return { min: box.minimumWorld.clone(), max: box.maximumWorld.clone() };
}

/**
 * Editor and Play navmesh overlay. Recast has no published `@recast-navigation/babylon`
 * helper; primitives come from Recast `DebugDrawerUtils` and land as a Babylon mesh.
 */
export class NavMeshDebugOverlay {
  mesh: Mesh | null = null;
  blockerMeshes: Mesh[] = [];
  private readonly scene: Scene;
  private generation = 0;
  /** The request the live overlay was built for; cleared with it. */
  private applied: { bytes: Uint8Array | null; blockers: string } | null = null;

  constructor(scene: Scene) {
    this.scene = scene;
    overlaysByScene.set(scene, this);
  }

  /** Draws `bytes`, a Scene's baked navmesh, on the plane it was baked on, and `blockers`. */
  async sync(
    bytes: Uint8Array | null,
    blockers: readonly NavDebugBlockerPose[] = [],
  ): Promise<void> {
    // Scene edits resync with an unchanged bake and unchanged blockers. Rebuilding adds and
    // disposes scene meshes and materials, which marks renderer readiness dirty for nothing.
    const request = { bytes, blockers: JSON.stringify(blockers) };
    const applied = this.applied;
    if (applied && sameBytes(applied.bytes, request.bytes) && applied.blockers === request.blockers && this.isLive()) return;
    this.applied = request;
    const generation = ++this.generation;
    try {
      await this.build(bytes, blockers, generation);
    } catch (error) {
      // A failed build must not make the identical request a no-op, nor leave what it was to replace.
      if (generation === this.generation) this.clear();
      throw error;
    }
  }

  /** What is drawn stays until the new one takes its place, so a mesh that grows in Play does not flicker. */
  private async build(
    bytes: Uint8Array | null,
    blockers: readonly NavDebugBlockerPose[],
    generation: number,
  ): Promise<void> {
    const positions: number[] = [];
    const indices: number[] = [];
    if (bytes && bytes.byteLength > 0) {
      const { plane } = readBakedNavMesh(bytes);
      // The main thread keeps no Recast object: the module (64 MiB) loads for the decode and unloads after it.
      const primitives = await withNavigation(() => generation === this.generation ? navMeshDebugPrimitives(bytes) : null);
      if (!primitives || generation !== this.generation) return;
      for (const primitive of primitives) {
        if (primitive.type !== "tris") continue;
        const start = positions.length / 3;
        for (const vertex of primitive.vertices) {
          if (plane === "xy") {
            positions.push(vertex[0], vertex[2], -NAVMESH_DEBUG_Y_OFFSET);
          } else {
            positions.push(vertex[0], vertex[1] + NAVMESH_DEBUG_Y_OFFSET, vertex[2]);
          }
        }
        for (let i = 0; i < primitive.vertices.length; i += 1) {
          indices.push(start + i);
        }
      }
    }
    const drawn = this.mesh, drawnBlockers = this.blockerMeshes;
    this.mesh = null;
    this.blockerMeshes = [];
    // A bake with no walkable triangles draws no fill, only its blockers.
    if (positions.length > 0) {
      const mesh = new Mesh("navmeshDebug", this.scene);
      mesh.isPickable = false;
      markEditorHelperMesh(mesh);
      mesh.receiveShadows = false;
      const data = new VertexData();
      data.positions = positions;
      data.indices = indices;
      data.applyToMesh(mesh);
      setUnlitMaterial(mesh, NAV_FILL_MATERIAL, {
        texture: null, color: [NAVMESH_DEBUG_FILL.r, NAVMESH_DEBUG_FILL.g, NAVMESH_DEBUG_FILL.b], alpha: 0.35, cutoff: 0, blend: true,
        textureAlpha: false,
      });
      mesh.renderingGroupId = RENDERING_GROUP.world;
      mesh.enableEdgesRendering();
      mesh.edgesWidth = 2;
      mesh.edgesColor = NAVMESH_DEBUG_EDGE.clone();
      this.mesh = mesh;
    }
    for (const pose of blockers) {
      const mesh = createNavDebugBlockerMesh(
        this.scene,
        `navmeshDebug:blocker:${pose.id}`,
        pose.kind,
      );
      mesh.receiveShadows = false;
      // A pretransform keeps the shear a nonuniformly scaled parent gives a turned child.
      mesh.setPreTransformMatrix(Matrix.FromArray(pose.world));
      this.blockerMeshes.push(mesh);
    }
    // The new one draws with the same material.
    drawn?.dispose(false, this.mesh === null);
    for (const mesh of drawnBlockers) mesh.dispose();
  }

  /** Every mesh this overlay built is still in the scene. */
  private isLive(): boolean {
    return (this.mesh === null || !this.mesh.isDisposed()) && this.blockerMeshes.every((mesh) => !mesh.isDisposed());
  }

  clear(): void {
    this.generation += 1;
    this.applied = null;
    this.mesh?.dispose(false, true);
    this.mesh = null;
    for (const mesh of this.blockerMeshes) mesh.dispose();
    this.blockerMeshes = [];
  }

  dispose(): void {
    this.clear();
    if (overlaysByScene.get(this.scene) === this) overlaysByScene.delete(this.scene);
  }
}
