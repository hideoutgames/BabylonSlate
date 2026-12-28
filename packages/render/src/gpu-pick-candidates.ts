import { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { Plane } from "@babylonjs/core/Maths/math.plane";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { hasStockVertexStage } from "./shadow-material-policy";
import { hasDeformingShadowBounds } from "./shadow-mesh-policy";
import { isWaterSurfaceMesh } from "./water-mesh-surface";

/**
 * Points and lines rasterise wider than the pixel their vertices land in (a line up to half a
 * pixel past the box that holds it), so the bounds of anything not drawn as plain triangles say
 * nothing about coverage. The fill mode is the one the mesh will draw with, which a scene-wide
 * wireframe or points switch and a per-mesh override both change.
 */
function keepsVertices(mesh: AbstractMesh, material: Material): boolean {
  if (material instanceof MultiMaterial) return material.subMaterials.every((part) => !part || keepsVertices(mesh, part));
  const fillMode = mesh instanceof Mesh ? mesh._getRenderingFillMode(material.fillMode) : material.fillMode;
  if (material.pointsCloud || material.wireframe || fillMode !== Material.TriangleFillMode) return false;
  return hasStockVertexStage(material);
}

/**
 * Whether `mesh` can only draw inside its bounding box, so a pick pixel its bounds miss is a pixel
 * it cannot cover. Anything the GPU may place elsewhere answers false and is always drawn:
 * skinned, morphed, baked-animation, lattice-deformed and padded-bounds meshes (the shadow
 * policy's deforming set), water, thin instances, LOD chains, meshes whose world matrix follows
 * the camera or whose bounds are not kept in sync, anything drawn as points or lines, and any
 * material that is not Babylon's stock vertex stage or a compiled static surface. A regular
 * instance draws its source's geometry through its own world matrix, so its source decides the
 * rest; a batch draws only the instances (and source) submitted, so each certifies its own.
 */
function boundsCertifyDrawnGeometry(mesh: AbstractMesh): boolean {
  if (mesh.doNotSyncBoundingInfo || mesh._masterMesh || mesh instanceof LinesMesh) return false;
  const source = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
  if (source instanceof Mesh && (source.hasThinInstances || source.getLODLevels().length > 0)) return false;
  if (hasDeformingShadowBounds(source) || isWaterSurfaceMesh(source)) return false;
  for (let node: Node | null = mesh; node; node = node.parent)
    if (node instanceof TransformNode && node.isWorldMatrixCameraDependent()) return false;
  return keepsVertices(source, source.material ?? source.getScene().defaultMaterial);
}

/** Whether a pick draws `mesh` wherever the tap lands, in view or not: nothing says which pixels it cannot cover. */
export function drawnByEveryPick(mesh: AbstractMesh): boolean { return !boundsCertifyDrawnGeometry(mesh); }

/** The mesh's world box, brought up to date the way drawing would, meets the frustum; corrupt bounds rule nothing out. */
function boundsMeetFrustum(mesh: AbstractMesh, planes: Plane[]): boolean {
  mesh.computeWorldMatrix();
  // The box alone: Babylon's sphere scales by the longest axis, which a shear outgrows.
  const box = mesh.getBoundingInfo().boundingBox;
  const { minimumWorld: min, maximumWorld: max } = box;
  if (!Number.isFinite(min.x + min.y + min.z + max.x + max.y + max.z)) return true;
  return box.isInFrustum(planes);
}

/**
 * The meshes a GPU pick must draw for the pixel whose clip volume is `planes`: every mesh whose
 * bounds meet it, plus every mesh whose bounds cannot be trusted. A mesh left out cannot cover the
 * pixel, so the nearest drawn fragment is the same as with every pickable mesh submitted.
 */
export function pickCandidates(scene: Scene, meshes: readonly AbstractMesh[], planes: Plane[]): AbstractMesh[] {
  const degenerate = planes.some((plane) => !Number.isFinite(plane.normal.x + plane.normal.y + plane.normal.z + plane.d));
  if (degenerate || scene.forcePointsCloud || scene.forceWireframe) return [...meshes];
  return meshes.filter((mesh) => !boundsCertifyDrawnGeometry(mesh) || boundsMeetFrustum(mesh, planes));
}
