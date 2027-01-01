import { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRenderingGroup } from "./instance-pool";
import { sortPooledLeaf } from "./pooled-visuals";
import { drawAmongCutouts } from "./sorted-cutouts";
import { tilemapLayerMeshes } from "./tilemap-chunk-parent";
import { batchedSpriteOf, compareMeshDrawIdentity, markSceneSortingChanged } from "./sprite-batch-handle";
import { SCENE_LAYER_3D_COMPONENT_CLASS_IDS, SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS, sortingLayerSortKey } from "@haptic/core";

/**
 * Babylon supports four rendering groups, reserved here for coarse separation
 * so a UI sprite can never sort behind world geometry no matter what its
 * `orderInLayer` says. Fine ordering inside a group is the `alphaIndex` sort
 * key below for meshes, and the position in `scene.particleSystems` for
 * particle systems (`applySortingToParticleSystem`).
 */
export const RENDERING_GROUP = {
  background: 0,
  world: 1,
  foreground: 2,
  ui: 3,
} as const;

/**
 * Water draws first among its rendering group's blended draws, below every sort key (they start at 0) and the editor
 * grid's 0. Drawn with the scene copy it covers whatever drew before it, so the grid, sorted visuals and other
 * translucent surfaces draw after it, composite over it where they are nearer and are hidden by its depth pre-pass
 * where it is.
 */
export const WATER_ALPHA_INDEX = -1;

export interface SortingLayerResolution {
  /** Index of the layer in the project's ordered list; -1 when unknown. */
  layerIndex: number;
  renderingGroupId: number;
  sortKey: number;
}

/**
 * The group a layer's name asks for: its own for a reserved name, else world geometry.
 * `listedLayerGroup` keeps the groups in the order of the project's list.
 */
export function renderingGroupForLayer(layerName: string): number {
  const key = layerName.trim().toLowerCase();
  if (key === "background") return RENDERING_GROUP.background;
  if (key === "foreground") return RENDERING_GROUP.foreground;
  if (key === "ui" || key === "overlay") return RENDERING_GROUP.ui;
  return RENDERING_GROUP.world;
}

/**
 * Groups draw in number order before any sort key counts, so a layer's group is never above that of a layer listed
 * after it. Default keeps `world`, which 3D visuals draw in and a Scene Layer draws above its 2D elements: a layer
 * listed before it takes the lowest group asked for from there up to Default, a later one the highest since. Layers
 * sharing a group order by sort key, and the built-in list gets the reserved groups as they are.
 */
function listedLayerGroup(sortingLayers: readonly string[], layerIndex: number): number {
  const groups = sortingLayers.map(renderingGroupForLayer);
  const listedDefault = sortingLayers.indexOf("Default");
  const pivot = listedDefault >= 0 ? listedDefault : Math.max(0, groups.lastIndexOf(RENDERING_GROUP.background));
  return layerIndex < pivot
    ? Math.min(...groups.slice(layerIndex, pivot + 1))
    : Math.max(...groups.slice(pivot, layerIndex + 1));
}

/** Resolve a layer name against the project's ordered sorting-layer list. */
export function resolveSortingLayer(
  sortingLayers: readonly string[],
  layerName: string,
  orderInLayer: number,
): SortingLayerResolution {
  const layerIndex = sortingLayers.indexOf(layerName);
  // An unknown layer sorts as if it were the default layer rather than
  // vanishing behind everything, but keeps its index reported as -1 so the
  // editor can flag it.
  return {
    layerIndex,
    renderingGroupId: layerIndex >= 0 ? listedLayerGroup(sortingLayers, layerIndex) : RENDERING_GROUP.world,
    sortKey: sortingLayerSortKey(sortingLayers, layerName, orderInLayer),
  };
}

/** Apply a resolved sorting layer to a mesh through `alphaIndex`. */
export function applySortingToMesh(
  mesh: { alphaIndex: number; renderingGroupId: number },
  resolution: SortingLayerResolution,
): void {
  mesh.alphaIndex = resolution.sortKey;
  mesh.renderingGroupId = resolution.renderingGroupId;
}

/** Each visual component is a group; Tilemap asset layers sort only inside it. */
export function applyComponentSorting(
  root: AbstractMesh,
  layers: readonly string[],
  layer = "Default",
  order = 0,
  groupId = root.name,
): void {
  const primary = resolveSortingLayer(layers, layer, order);
  // Tilemap chunks hang under the root, or under an unbounded map's pivot node.
  for (const mesh of [root, ...tilemapLayerMeshes(root), ...root.getChildMeshes(true).filter((child) =>
    !child.metadata?.tilemapLayer && child.name === `${root.name}-blend`,
  )]) {
    const before = { alphaIndex: mesh.alphaIndex, group: mesh.renderingGroupId, id: mesh.metadata?.sortingGroupId, key: mesh.metadata?.sortingLayerKey };
    applySortingToMesh(mesh, primary);
    const internal = mesh.metadata?.tilemapLayer as
      { name: string; order: number; ordinal: number } | undefined;
    const sortingLayerKey = internal ? resolveSortingLayer(layers, internal.name, internal.order).sortKey : 0;
    mesh.metadata = {
      ...(mesh.metadata ?? {}),
      sortingGroupId: groupId,
      sortingLayerKey,
    };
    drawAmongCutouts(mesh);
    // World sprite batches keep the cutout order of the meshes drawn among them (`world-sprite-batcher.ts`).
    if (before.alphaIndex !== mesh.alphaIndex || before.group !== mesh.renderingGroupId || before.id !== groupId || before.key !== sortingLayerKey) {
      markSceneSortingChanged(mesh.getScene());
    }
  }
  // A pooled visual's drawn leaf sorts as its root does.
  sortPooledLeaf(root);
  batchedSpriteOf(root)?.setSorting({
    renderingGroupId: primary.renderingGroupId,
    alphaIndex: primary.sortKey,
    sortingGroupId: groupId,
  });
}

/**
 * Alpha-test draws do not populate Babylon's transparent SubMesh alpha index. A world sprite batch sorts as the first
 * sprite it draws (`world-sprite-batcher.ts`), which keeps the order those sprites drawn one by one would have.
 */
export function compareAlphaTestDraws(a: SubMesh, b: SubMesh): number {
  const left = a.getMesh();
  const right = b.getMesh();
  return left.alphaIndex - right.alphaIndex || compareMeshDrawIdentity(left, right);
}

/**
 * Sort opaque draws by material first (preserving Babylon's zero-rebind batching),
 * then coarse front-to-back by squared camera distance so early-Z rejects occluded
 * PBR fragments without extra material state changes.
 */
export function compareOpaqueDraws(a: SubMesh, b: SubMesh): number {
  const meshA = a.getMesh();
  const meshB = b.getMesh();
  const matA = meshA.material?.uniqueId ?? -1;
  const matB = meshB.material?.uniqueId ?? -1;
  if (matA !== matB) return matA - matB;
  const scene = meshA.getScene?.();
  const camera = scene?.activeCamera;
  // Sort front-to-back only in lit 3D perspective views where early-Z rejects heavy fragment shading;
  // unlit/orthographic views (such as 2D HUD Scene Layers) keep authored/creation order for coplanar quads.
  if (scene?.lightsEnabled && camera && camera.mode === Camera.PERSPECTIVE_CAMERA) {
    const cam = camera.globalPosition;
    const centerA = a.getBoundingInfo?.()?.boundingSphere?.centerWorld;
    const centerB = b.getBoundingInfo?.()?.boundingSphere?.centerWorld;
    if (cam && centerA && centerB) {
      const dxA = centerA.x - cam.x;
      const dyA = centerA.y - cam.y;
      const dzA = centerA.z - cam.z;
      const dxB = centerB.x - cam.x;
      const dyB = centerB.y - cam.y;
      const dzB = centerB.z - cam.z;
      const distDiff = (dxA * dxA + dyA * dyA + dzA * dzA) - (dxB * dxB + dyB * dyB + dzB * dzB);
      if (distDiff !== 0) return distDiff;
    }
  }
  return meshA.uniqueId - meshB.uniqueId;
}

/** Preserve blended passes and depth policy while ordering opaque front-to-back per material and cutout visuals. */
export function configureCutoutSorting(scene: Pick<Scene, "setRenderingOrder">): void {
  for (const group of Object.values(RENDERING_GROUP)) {
    scene.setRenderingOrder(group, compareOpaqueDraws, compareAlphaTestDraws, null);
  }
}

/** Components whose visuals draw in their sorting layer's group (`applyComponentSorting`). */
function sortsByLayer(component: { classId: string }): boolean {
  return component.classId === "SpriteComponent" || component.classId === "TilemapComponent";
}

/**
 * 3D MeshComponent visuals share `RENDERING_GROUP.world` with the editor grid. An actor with Scene Layer (overlay)
 * components draws them in `RENDERING_GROUP.background`, as a Play layer does, and only its 3D components' visuals
 * (`SCENE_LAYER_3D_COMPONENT_CLASS_IDS`) in `world`, so the editor's 2D overlay viewports, which clear depth before
 * `world` (`configureOverlayRenderingGroups`), draw a layer's 3D content over its 2D content whatever their Z-Order.
 */
export function applyWorldVisualGroup(
  mesh: {
    name: string;
    renderingGroupId: number;
    metadata?: unknown;
    getChildMeshes: () => Array<{ name: string; parent: unknown; renderingGroupId: number; metadata?: unknown }>;
  },
  actor: { components: ReadonlyArray<{ id?: string; classId: string }> },
  isOtherActor: (node: { name: string }) => boolean = () => false,
): void {
  const layered = actor.components.some(sortsByLayer);
  // Whether each component's visual sorts by layer, by its name (`editorComponentMeshName`); its parts hang under it.
  const visuals = layered ? new Map(actor.components.map((component) => [`${mesh.name}|${component.id}`, sortsByLayer(component)])) : undefined;
  // A child actor keeps the group its own components give it, and a Sprite or Tilemap its sorting layer's.
  const keepsGroup = (child: GroupedMesh) => {
    for (let node: GroupedMesh | null = child; node && node !== mesh; node = (node.parent as GroupedMesh | null) ?? null) {
      if (isOtherActor(node)) return true;
      const sorted = visuals?.get(node.name);
      if (sorted !== undefined) return sorted;
    }
    return layered;
  };
  const groupOf = overlayVisualGroup(mesh, actor);
  if (!isEditorHelperBillboard(mesh) && !layered) {
    mesh.renderingGroupId = groupOf(mesh);
  }
  for (const child of mesh.getChildMeshes()) {
    if (isEditorHelperBillboard(child) || keepsGroup(child)) continue;
    const group = groupOf(child);
    // A pool member draws in its group's rendering group (its own setter warns and does nothing).
    if (child instanceof InstancedMesh) setMeshRenderingGroup(child, group);
    else child.renderingGroupId = group;
  }
}

type GroupedMesh = { name: string; parent?: unknown };

/** The rendering group of each of an actor's visuals: `world`, except for the 2D visuals of an overlay actor. */
function overlayVisualGroup(
  root: GroupedMesh,
  actor: { components: ReadonlyArray<{ id?: string; classId: string }> },
): (mesh: GroupedMesh) => number {
  if (!actor.components.some((component) => OVERLAY_CLASS_IDS.has(component.classId))) return () => RENDERING_GROUP.world;
  const threeD = actor.components.filter((component) => SCENE_LAYER_3D_CLASS_IDS.has(component.classId) && component.id);
  if (threeD.length === 0) return () => RENDERING_GROUP.background;
  // A component's visual is named `<actor mesh>|<component id>` (`editorComponentMeshName`); its parts hang under it.
  const names = new Set(threeD.map((component) => `${root.name}|${component.id!}`));
  return (mesh) => {
    for (let node: GroupedMesh | null = mesh; node; node = (node.parent as GroupedMesh | null) ?? null) {
      if (names.has(node.name)) return RENDERING_GROUP.world;
      if (node === root) break;
    }
    return RENDERING_GROUP.background;
  };
}

const OVERLAY_CLASS_IDS: ReadonlySet<string> = new Set(SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS);
const SCENE_LAYER_3D_CLASS_IDS: ReadonlySet<string> = new Set(SCENE_LAYER_3D_COMPONENT_CLASS_IDS);

function isEditorHelperBillboard(mesh: { metadata?: unknown }): boolean {
  return (
    (mesh.metadata as { editorCameraModel?: boolean } | null)?.editorCameraModel === true ||
    typeof (mesh.metadata as { editorBillboard?: unknown } | null)
      ?.editorBillboard === "string"
  );
}

/**
 * Keep rendering groups on one depth buffer so the world-group grid is
 * occluded by meshes instead of compositing as a cleared underlay.
 */
export function configureEditorRenderingGroups(scene: {
  setRenderingAutoClearDepthStencil: (
    renderingGroupId: number,
    autoClear: boolean,
    depth?: boolean,
    stencil?: boolean,
  ) => void;
}): void {
  for (const group of [
    RENDERING_GROUP.background,
    RENDERING_GROUP.world,
    RENDERING_GROUP.foreground,
    RENDERING_GROUP.ui,
  ] as const) {
    scene.setRenderingAutoClearDepthStencil(group, false);
  }
}

/**
 * A 2D overlay viewport (a Scene Layer tab, a SceneLayerActor Class) clears depth before `RENDERING_GROUP.world`, as a
 * Play layer Scene does (Babylon's default), so its 3D visuals draw over its 2D ones; its grid draws with the 2D
 * visuals in `background` (`createEditorGrid`'s `overlay`). Every other group keeps the editor's one depth buffer.
 */
export function configureOverlayRenderingGroups(scene: {
  setRenderingAutoClearDepthStencil: (renderingGroupId: number, autoClear: boolean, depth?: boolean, stencil?: boolean) => void;
}): void {
  configureEditorRenderingGroups(scene);
  scene.setRenderingAutoClearDepthStencil(RENDERING_GROUP.world, true, true, true);
}

const particleSortKeys = new WeakMap<object, number>();
const particleOrderRevisions = new WeakMap<object, number>();

/** Changes whenever `applySortingToParticleSystem` moves a system in the scene's list. */
export function particleDrawOrderRevision(scene: object): number {
  return particleOrderRevisions.get(scene) ?? 0;
}

/**
 * Babylon particle systems have no `alphaIndex`: a rendering group draws its
 * systems in `scene.particleSystems` order. The system moves before the first
 * sorted system with a higher sort key, so sorted systems stay in key order
 * (equal keys keep creation order) and unsorted systems keep their place.
 */
export function applySortingToParticleSystem(
  system: { renderingGroupId: number; getScene(): { particleSystems: object[] } | null },
  resolution: SortingLayerResolution,
): void {
  system.renderingGroupId = resolution.renderingGroupId;
  particleSortKeys.set(system, resolution.sortKey);
  const scene = system.getScene();
  const systems = scene?.particleSystems;
  const from = systems?.indexOf(system) ?? -1;
  if (!scene || !systems || from < 0) return;
  systems.splice(from, 1);
  let to = -1;
  let afterLowerKeys = 0;
  for (let index = 0; index < systems.length; index++) {
    const key = particleSortKeys.get(systems[index]!);
    if (key === undefined) continue;
    if (key > resolution.sortKey) { to = index; break; }
    afterLowerKeys = index + 1;
  }
  if (to < 0) to = Math.max(from, afterLowerKeys);
  systems.splice(to, 0, system);
  if (to !== from) particleOrderRevisions.set(scene, particleDrawOrderRevision(scene) + 1);
}
