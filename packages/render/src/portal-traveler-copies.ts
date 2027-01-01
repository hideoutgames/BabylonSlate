import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { portalLocalPoint, portalMap, type PortalFrame, type PortalMap } from "@haptic/core";
import { carryInstanceParameters, followInstanceParameters } from "./instance-parameters";
import { copyVisualRandom } from "./instance-random";
import { isPortalSurfaceMesh } from "./portal-surface-state";
import { scenePortalOpenings } from "./portals";
import { admitSceneMeshWith } from "./scene-stream-admission";
import type { SnapshotSceneBinding } from "./snapshot-binding";

type Copy = { readonly source: Mesh | InstancedMesh; readonly mesh: Mesh | InstancedMesh; readonly world: Matrix; bounds: BoundingInfo | null };
type Traveler = {
  slots: readonly number[];
  copies: Map<AbstractMesh, Copy>;
  /** Where it last came out, and from where, until it has wholly left that opening. */
  arrival: { into: string; out: string } | null;
};

/**
 * What an actor shows on the far side of an opening it reaches through: a copy of each of its meshes that lies partly
 * or wholly past the plane, sharing geometry, Material, skeleton and morph targets, moved by the same passage the actor
 * would make. The surface hides what is past the plane on the near side, and a view through it starts at the far plane,
 * so the two halves meet in it. After the actor has gone through, the part still behind it shows where it came from.
 *
 * Copies wait, hidden, from the moment an actor is near an opening (`portalTravelers`), so none is made as it enters.
 */
export class PortalTravelerCopies {
  private readonly scene: Scene;
  private readonly binding: SnapshotSceneBinding;
  private readonly travelers = new Map<number, Traveler>();
  private readonly carried = new Matrix();

  constructor(scene: Scene, binding: SnapshotSceneBinding) {
    this.scene = scene;
    this.binding = binding;
  }

  setTravelers(near: readonly { slotId: number; slots: readonly number[] }[]): void {
    const kept = new Set(near.map(({ slotId }) => slotId));
    for (const [slotId, traveler] of this.travelers) if (!kept.has(slotId)) {
      this.release(traveler);
      this.travelers.delete(slotId);
    }
    for (const { slotId, slots } of near) {
      const traveler = this.travelers.get(slotId);
      if (traveler) traveler.slots = slots;
      else this.travelers.set(slotId, { slots, copies: new Map(), arrival: null });
    }
  }

  traveled(slotId: number, into: string, out: string): void {
    const traveler = this.travelers.get(slotId);
    if (traveler) traveler.arrival = { into, out };
  }

  /** Before each draw: where every reaching mesh shows on the other side. */
  update(): void {
    if (!this.travelers.size) return;
    const portals = scenePortalOpenings(this.scene);
    for (const traveler of this.travelers.values()) {
      const meshes = this.meshesOf(traveler.slots);
      for (const [source, copy] of traveler.copies) if (!meshes.has(source) || copy.mesh.isDisposed()) {
        this.releaseCopy(copy);
        traveler.copies.delete(source);
      }
      const passage = portals && this.passageOf(traveler, meshes, portals);
      for (const source of meshes) {
        let copy = traveler.copies.get(source);
        if (!copy) traveler.copies.set(source, copy = this.copyOf(source as Mesh | InstancedMesh));
        followInstanceParameters(source, copy.mesh);
        const shows = !!passage && source.isEnabled() && source.isVisible && source.visibility > 0 && reaches(source, passage.through);
        if (shows) this.place(copy, passage.map);
        if (copy.mesh.isEnabled(false) !== shows) copy.mesh.setEnabled(shows);
      }
    }
  }

  /** The opening an actor stands in and the way through it; null while it stands in none. */
  private passageOf(
    traveler: Traveler, meshes: ReadonlySet<AbstractMesh>, { openings, keys }: NonNullable<ReturnType<typeof scenePortalOpenings>>,
  ): { through: PortalFrame; map: PortalMap } | null {
    const arrival = traveler.arrival;
    if (arrival) {
      const out = openings[keys.indexOf(arrival.out)], into = openings[keys.indexOf(arrival.into)];
      if (out && into && [...meshes].some((mesh) => reaches(mesh, out.frame))) return { through: out.frame, map: portalMap(out.frame, into.frame) };
      traveler.arrival = null;
    }
    for (const opening of openings) {
      const target = openings[opening.link];
      if (target && [...meshes].some((mesh) => straddles(mesh, opening.frame))) return { through: opening.frame, map: portalMap(opening.frame, target.frame) };
    }
    return null;
  }

  private meshesOf(slots: readonly number[]): Set<AbstractMesh> {
    const found = new Set<AbstractMesh>();
    for (const slot of slots) {
      const root = this.binding.meshes.get(slot);
      if (!root) continue;
      for (const mesh of [root, ...root.getChildMeshes()])
        if ((mesh instanceof Mesh || mesh instanceof InstancedMesh) && !mesh.isDisposed() && mesh.getTotalVertices() > 0 &&
          !(mesh instanceof Mesh && mesh.isBlocked) && !isPortalSurfaceMesh(mesh) && !mesh.name.startsWith("__")) found.add(mesh);
    }
    return found;
  }

  private copyOf(source: Mesh | InstancedMesh): Copy {
    const name = `portalCopy:${source.name}`;
    const mesh = source instanceof InstancedMesh ? source.sourceMesh.createInstance(name) : source.clone(name, null, true, false);
    mesh.setEnabled(false);
    mesh.parent = null;
    copyVisualRandom(source, mesh);
    admitSceneMeshWith(mesh, source);
    carryInstanceParameters(source, mesh);
    mesh.isPickable = false;
    mesh.doNotSerialize = true;
    mesh.checkCollisions = false;
    return { source, mesh, world: Matrix.Identity(), bounds: null };
  }

  private place(copy: Copy, map: PortalMap): void {
    const { source, mesh } = copy;
    const { x, y, z, w } = map.rotation;
    Matrix.ComposeToRef(Vector3.OneReadOnly, new Quaternion(x, y, z, w), new Vector3(map.translation.x, map.translation.y, map.translation.z), this.carried);
    source.computeWorldMatrix(true).multiplyToRef(this.carried, copy.world);
    if (mesh instanceof Mesh) {
      if (mesh.material !== source.material) mesh.material = source.material;
      if (mesh.skeleton !== source.skeleton) mesh.skeleton = source.skeleton;
      if (mesh.morphTargetManager !== (source as Mesh).morphTargetManager) mesh.morphTargetManager = (source as Mesh).morphTargetManager;
      mesh.receiveShadows = source.receiveShadows;
    }
    mesh.visibility = source.visibility;
    mesh.layerMask = source.layerMask;
    mesh.renderingGroupId = source.renderingGroupId;
    mesh.alwaysSelectAsActiveMesh = source.alwaysSelectAsActiveMesh;
    const bounds = source.getBoundingInfo();
    if (copy.bounds !== bounds) {
      copy.bounds = bounds;
      mesh.setBoundingInfo(new BoundingInfo(bounds.minimum, bounds.maximum));
    }
    mesh.freezeWorldMatrix(copy.world);
  }

  private releaseCopy({ mesh }: Copy): void {
    // Its geometry, Material and skeleton are the actor's.
    mesh.skeleton = null;
    mesh.dispose(false, false);
  }

  private release(traveler: Traveler): void {
    for (const copy of traveler.copies.values()) this.releaseCopy(copy);
    traveler.copies.clear();
  }

  dispose(): void {
    for (const traveler of this.travelers.values()) this.release(traveler);
    this.travelers.clear();
  }
}

/** A mesh's bounding sphere before (-) or behind (+) an opening, when it lies within the opening's outline; else null. */
function depthThrough(mesh: AbstractMesh, frame: PortalFrame): { z: number; radius: number } | null {
  mesh.computeWorldMatrix(true);
  const { centerWorld, radiusWorld: radius } = mesh.getBoundingInfo().boundingSphere;
  const { x, y, z } = portalLocalPoint(frame, centerWorld);
  return Math.abs(x) <= frame.halfWidth + radius && Math.abs(y) <= frame.halfHeight + radius ? { z, radius } : null;
}

/** Whether part of the mesh is past the plane, in the opening. */
function reaches(mesh: AbstractMesh, frame: PortalFrame): boolean {
  const depth = depthThrough(mesh, frame);
  return !!depth && depth.z > -depth.radius && depth.z < REACH + depth.radius;
}

function straddles(mesh: AbstractMesh, frame: PortalFrame): boolean {
  const depth = depthThrough(mesh, frame);
  return !!depth && Math.abs(depth.z) < depth.radius;
}

/** How far past an opening a separate part of an actor that stands in it still counts as reaching through (2 m). */
const REACH = 200;
