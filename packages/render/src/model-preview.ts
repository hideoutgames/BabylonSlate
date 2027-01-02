import { UNITS_PER_METRE } from "@haptic/core";
import "./gltf-loader";
import { applyMaterialBounds } from "./material-bounds";
import { setDrawnMaterial } from "./pooled-visuals";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { Material } from "@babylonjs/core/Materials/material";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { loadModelContainer, modelMaterialIndexOf, parentContainerRoots } from "./model-container";
import { DEFAULT_MODEL_IMPORT_SCALE, normalizeModelImportScale, type ModelMaterialSlot } from "@haptic/assets";
import {
  createMaterialPreviewScene,
  retargetPreviewCamera,
  type MaterialPreviewScene,
} from "./material-preview";
import { noteModelFile } from "./mesh-file-axes";
import { MODEL_IMPORT_SCALE_NODE_NAME } from "./skeleton-preview";
import { VisualBundle } from "./visual-bundle";
import {
  isGltfModelBytes,
} from "./model-mesh";
import { visualMeshes } from "./visual-meshes";
import { isTilemapChunkMesh } from "./tilemap-mesh";

export { visualMeshes } from "./visual-meshes";

/**
 * Draw each of a Model's meshes with its slot's Material: the slot whose index is the glTF material its primitive
 * draws with in the file. A slot without a Material, or whose Material does not resolve, draws the engine default.
 * What stands under one of `excludedRoots` is another Model.
 */
export function applyModelMaterialSlots(
  root: AbstractMesh,
  slots: readonly Pick<ModelMaterialSlot, "index" | "name" | "materialGuid">[],
  resolveMaterial: (guid: string) => Material | null,
  excludedRoots?: Pick<ReadonlySet<AbstractMesh>, "has">,
): void {
  const guids = new Map(slots.map((slot) => [slot.index, slot.materialGuid]));
  for (const mesh of visualMeshes(root, excludedRoots)) {
    if (isTilemapChunkMesh(mesh)) continue;
    const index = modelMaterialIndexOf(mesh);
    if (index === undefined) continue;
    const guid = index === null ? null : guids.get(index) ?? null;
    // A pooled leaf moves to the group of its Material (`setDrawnMaterial`).
    applyMaterialBounds(setDrawnMaterial(mesh, guid ? resolveMaterial(guid) : null));
  }
}

/** The model preview's closest and farthest orbit (25 cm and 400 m). */
const MODEL_PREVIEW_MIN_RADIUS = 0.25 * UNITS_PER_METRE;
const MODEL_PREVIEW_MAX_RADIUS = 400 * UNITS_PER_METRE;

export function createModelPreviewScene(
  engine: Parameters<typeof createMaterialPreviewScene>[0],
  options: { transparent?: boolean } = {},
): MaterialPreviewScene {
  const host = createMaterialPreviewScene(engine);
  host.mesh.isVisible = false;
  host.mesh.isPickable = false;
  host.camera.lowerRadiusLimit = MODEL_PREVIEW_MIN_RADIUS;
  host.camera.upperRadiusLimit = MODEL_PREVIEW_MAX_RADIUS;
  // Imported models can be much smaller than the material preview primitive.
  // Keep the near plane inside the closest allowed orbit distance, and the far plane well past the farthest.
  host.camera.minZ = 0.01 * UNITS_PER_METRE;
  host.camera.maxZ = 10_000 * UNITS_PER_METRE;
  if (options.transparent) {
    host.scene.clearColor = new Color4(0, 0, 0, 0);
  }
  return host;
}

/** glTF container root under the hidden preview placeholder (not the placeholder mesh). */
export function previewRigRoot(host: MaterialPreviewScene): TransformNode {
  const child = host.mesh
    .getChildTransformNodes(true)
    .find((node) => !node.name.endsWith("_overlay"));
  return child ?? host.mesh;
}

const previewRequests = new WeakMap<MaterialPreviewScene, object>();
const previewBundles = new WeakMap<MaterialPreviewScene, VisualBundle>();

/** World-space bounds of a node tree's origins. */
function nodeExtent(root: TransformNode): { min: Vector3; max: Vector3 } {
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const node of root.getChildTransformNodes(false)) {
    node.computeWorldMatrix(true);
    const position = node.getAbsolutePosition();
    min.minimizeInPlace(position);
    max.maximizeInPlace(position);
  }
  return { min, max };
}

export interface ModelPreviewSource {
  dispose(): void;
  /** Shows the model at another Import Scale, without loading it again; the camera keeps its view of it. */
  setImportScale(importScale: number): void;
  /** Width, height and depth of what it draws at rest, in centimetres; null where it draws nothing. */
  size(): Vector3 | null;
  animationGroups: AnimationGroup[];
  meshes: AbstractMesh[];
  hasMesh: boolean;
}

export async function loadModelPreviewSource(
  host: MaterialPreviewScene,
  bytes: Uint8Array,
  importScale = DEFAULT_MODEL_IMPORT_SCALE,
): Promise<ModelPreviewSource | null> {
  if (!isGltfModelBytes(bytes)) return null;
  const request = {};
  previewRequests.set(host, request);
  const container = await loadModelContainer(host.scene, bytes, "model-preview.glb");
  const bundle = new VisualBundle();
  bundle.ownRenderUser(container);
  if (host.scene.isDisposed || host.mesh.isDisposed() || previewRequests.get(host) !== request) {
    bundle.dispose();
    return null;
  }
  const priorTarget = host.camera.target.clone();
  const priorRadius = host.camera.radius;
  try {
    const wrapper = new TransformNode(MODEL_IMPORT_SCALE_NODE_NAME, host.scene);
    bundle.ownRenderUser({ dispose: () => { if (!wrapper.isDisposed()) wrapper.dispose(true); } });
    const scale = normalizeModelImportScale(importScale);
    wrapper.scaling.set(scale, scale, scale);
    wrapper.setEnabled(false);
    // Into the scene first: a container whose roots hang under a node it does not hold is not a valid hierarchy.
    container.addAllToScene();
    parentContainerRoots(wrapper, container);
    noteModelFile(wrapper);
    host.mesh.visibility = 0;
    host.mesh.computeWorldMatrix(true);
    // Imported joint transforms can put the visible rest pose far from raw vertices.
    // Refresh once for framing; avoid CPU skinning on every preview frame.
    for (const skeleton of container.skeletons) skeleton.prepare(true);
    for (const mesh of container.meshes) {
      if (mesh.skeleton) mesh.refreshBoundingInfo({ applySkeleton: true });
    }
    const previous = previewBundles.get(host);
    // Frame the candidate alone; the prior generation can still be visible.
    wrapper.computeWorldMatrix(true);
    const hasMesh = container.meshes.some((mesh) => mesh.getTotalVertices() > 0);
    // A file with nothing to draw (an animation library) frames its nodes, which its bones show.
    const extent = hasMesh
      ? wrapper.getHierarchyBoundingVectors(true, (mesh) => mesh instanceof AbstractMesh && mesh.getTotalVertices() > 0)
      : nodeExtent(wrapper);
    const center = extent.min.add(extent.max).scale(0.5);
    if ([center.x, center.y, center.z].every(Number.isFinite)) retargetPreviewCamera(host.camera, center);
    const size = extent.max.subtract(extent.min).length();
    if (Number.isFinite(size) && size > 0) {
      const lower = host.camera.lowerRadiusLimit ?? MODEL_PREVIEW_MIN_RADIUS;
      const upper = host.camera.upperRadiusLimit ?? MODEL_PREVIEW_MAX_RADIUS;
      host.camera.radius = Math.min(upper, Math.max(lower, size * 1.2));
    }
    wrapper.parent = host.mesh;
    wrapper.setEnabled(true);
    previewBundles.set(host, bundle);
    const observer = host.mesh.onDisposeObservable.addOnce(() => bundle.dispose());
    bundle.cancelWith(() => host.mesh.onDisposeObservable.remove(observer));
    previous?.dispose();
    /** Where the last scale left the camera and how far off it belongs, which its limits may not allow. */
    let held: { at: number; distance: number } | null = null;
    return {
      dispose: () => bundle.dispose(),
      setImportScale: (next) => {
        const { camera } = host, from = wrapper.scaling.x, to = normalizeModelImportScale(next);
        if (wrapper.isDisposed() || from === to) return;
        wrapper.scaling.setAll(to);
        noteModelFile(wrapper);
        retargetPreviewCamera(camera, camera.target.scale(to / from));
        const distance = (held?.at === camera.radius ? held.distance : camera.radius) * to / from;
        camera.radius = Math.min(camera.upperRadiusLimit ?? MODEL_PREVIEW_MAX_RADIUS, Math.max(camera.lowerRadiusLimit ?? MODEL_PREVIEW_MIN_RADIUS, distance));
        held = { at: camera.radius, distance };
      },
      size: () => hasMesh ? extent.max.subtract(extent.min).scaleInPlace(wrapper.scaling.x / scale) : null,
      animationGroups: container.animationGroups,
      meshes: container.meshes,
      hasMesh,
    };
  } catch (error) {
    retargetPreviewCamera(host.camera, priorTarget);
    host.camera.radius = priorRadius;
    bundle.dispose();
    throw error;
  }
}
