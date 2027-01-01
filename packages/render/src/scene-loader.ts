import { createPooledPrimitiveVisual, POOLED_LEAF_SUFFIX } from "./pooled-primitive-visual";
import { nameVisual } from "./instance-parameters";
import { syncPooledLeafFlags } from "./pooled-visuals";
import { applyOccluderProperty } from "./view-occlusion";
import { Quaternion, Vector3, type Matrix } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Node } from "@babylonjs/core/node";
import { isEditorGuideFrame } from "./helper-mesh";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { CreateSphereVertexData } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { DEFAULT_GRAVITY, resolveOverlayLayout, UNITS_PER_METRE } from "@haptic/core";
import { overlayLayoutTextOf } from "./text2d-layout-fonts";
import { applyEditorLayoutClips } from "./overlay-layout-render";
import { bindEditorCable, configureCableMesh, findEditorCableMesh, hasEditorCableMeshes, pruneEditorCables, updateCablePreview } from "./cable-mesh";
import { authoredActorMatrices, authoredComponentActorTransform, authoredTransformMatrix } from "./authored-transform-matrices";
import { syncFogVolumeGuideAttachments } from "./fog-volume-guide";
import type { SerializedActor, SerializedComponent, SerializedScene, SerializedTransform } from "@haptic/core";
import { applyComponentShadowParticipation } from "./shadow-controller";
import { isUIControl2DClass } from "@haptic/core";
import { applyOverlayVisualStyle } from "./overlay-visual-style";
import { supportsOverlayVisualStyle } from "@haptic/core";
import {
  identitySerializedTransform,
  fogVolumeBindings,
  decalBindings,
  reflectionProbeBindings,
  parseCableProperties,
} from "@haptic/core";
import type { MeshAssetContext } from "./mesh-assets";
import {
  beginSlotModelAnimLoad,
  createModelActorRoot,
  hideModelPlaceholder,
  isEditorModelPlaceholder,
} from "./glb-anim";
import { installModelSources } from "./mesh-assets";
import { syncAuthoredIllumination } from "./scene-illumination";
import {
  applyEditorBillboardFromActor,
  applyEditorBillboardPass,
  createEditorBillboard,
  isEditorBillboardMesh,
  parseEditorBillboardIcon,
  syncEditorBillboardParentScale,
} from "./editor-billboard";
import { isSkyboxMesh } from "./skybox";
import { drawnWhateverTheViewOnPurpose } from "./play-view-culling";
import { isColliderVisualMesh } from "./collider-visual";
import { GRID_MESH_NAME } from "./editor-grid";
import { isEditorCameraModel } from "./editor-camera-model";
import { attachmentParentFor } from "./spring-arm";
import { refreshText2DMaterials, text2DBitmapBytes } from "./text2d-mesh";
import { applyAuthoredMaterialInstance } from "./authored-material-instance";
import { acceptsUserInterfaceMaterial } from "./user-interface-material";
import {
  applyWorldVisualGroup,
  RENDERING_GROUP,
} from "./sorting";
import {
  helperBillboardIconOf, isBillboardComponent, needsOriginRoot, parentVisualComponentId, SceneActorIndex, stringProp,
  VISUAL_COMPONENT_CLASS_IDS, visualComponentsOf, type SceneActorSource,
} from "./scene-visual-classify";
import { editorMeshKindOf } from "./scene-visual-fingerprint";
import {
  applyAuthoredComponentSorting, createMeshForComponent, createPrimitiveMesh, createSpriteComponentMesh,
  createTilemapComponentMesh,
} from "./scene-component-mesh";
import { attachMeshCollisionDashes } from "./mesh-collision-dashes";
import { tilemapLayerMeshes } from "./tilemap-chunk-parent";
import { ObjectMarks } from "./object-table";

// Classification, fingerprints, the per-component mesh factory and collision dashes live in their own modules; this
// stays their stable import path.
export {
  hasSurfaceVisual, helperBillboardIconOf, needsOriginRoot, SceneActorIndex, type SceneActorSource,
} from "./scene-visual-classify";
export { actorVisualFingerprint, editorMeshKindOf } from "./scene-visual-fingerprint";
export { createMeshForComponent, createPrimitiveMesh } from "./scene-component-mesh";
export { syncMeshCollisionDashes } from "./mesh-collision-dashes";

/** Editor meshes are named so picking can map a hit back to an actor id. */
export const EDITOR_ACTOR_MESH_PREFIX = "editorActor:";

/** Child visual meshes: `editorActor:<actorId>|<componentId>`. */
const EDITOR_COMPONENT_MESH_SEP = "|";

/** Hidden volumetric collider on origin-root actors so tap pick hits a volume, not a thin billboard (75 cm). */
const EDITOR_ORIGIN_PICK_DIAMETER = 0.75 * UNITS_PER_METRE;

const EDITOR_HELPER_BILLBOARD_ID = "billboard";

export function editorMeshName(actorId: string): string {
  return `${EDITOR_ACTOR_MESH_PREFIX}${actorId}`;
}

export function editorComponentMeshName(
  actorId: string,
  componentId: string,
): string {
  return `${EDITOR_ACTOR_MESH_PREFIX}${actorId}${EDITOR_COMPONENT_MESH_SEP}${componentId}`;
}

/**
 * Whether `node`, somewhere under `visual`, is another actor's root or another component's visual rather than a part of
 * it (a model's node, `<visual>:drawn`): what writes `visual`'s look stops there.
 */
export function isOtherEditorVisual(node: { name: string }, visual: { name: string }): boolean {
  return node.name.startsWith(EDITOR_ACTOR_MESH_PREFIX) && !node.name.startsWith(`${visual.name}:`);
}

export function actorIdFromMeshName(meshName: string): string | null {
  if (!meshName.startsWith(EDITOR_ACTOR_MESH_PREFIX)) return null;
  const rest = meshName.slice(EDITOR_ACTOR_MESH_PREFIX.length);
  const pipe = rest.indexOf(EDITOR_COMPONENT_MESH_SEP);
  if (pipe >= 0) return rest.slice(0, pipe);
  // A pooled primitive's drawn leaf is `editorActor:<id>:drawn` (`createPooledPrimitiveVisual`).
  if (rest.endsWith(POOLED_LEAF_SUFFIX)) return rest.slice(0, -POOLED_LEAF_SUFFIX.length);
  // Chunk children are `editorActor:<id>:<layer>:<cx>:<cy>` plus optional
  // `:aN` atlas suffix and `:anim`.
  const chunk =
    /^(.*):([^:]+):(-?\d+):(-?\d+)(?::a\d+)?(?::anim)?$/.exec(rest);
  return chunk ? chunk[1]! : rest;
}

export function clearSceneMeshes(scene: Scene): void {
  scene.meshes.slice().forEach((mesh) => {
    if (mesh.name !== "__root__") {
      mesh.dispose();
    }
  });
}

/** Each Scene's one origin pick sphere geometry, which every actor's origin root draws and picks with. */
const originGeometries = new WeakMap<Scene, Geometry>();

/**
 * The actor's origin root: an invisible pick proxy, the sphere `MeshBuilder.CreateSphere` makes at its default 32
 * segments, sharing the Scene's one sphere geometry (`originGeometries`) instead of holding its own copy of the vertex
 * data. The geometry goes with the last root that draws it, and the next root makes it again.
 */
function createOriginRootMesh(scene: Scene, actor: SerializedActor): Mesh {
  const side = Mesh._GetDefaultSideOrientation(undefined);
  let geometry = originGeometries.get(scene);
  if (!geometry || geometry.isDisposed()) {
    geometry = new Geometry(Geometry.RandomId(), scene, CreateSphereVertexData({ diameter: EDITOR_ORIGIN_PICK_DIAMETER, sideOrientation: side }), false);
    originGeometries.set(scene, geometry);
  }
  const root = new Mesh(editorMeshName(actor.id), scene);
  root._originalBuilderSideOrientation = side;
  geometry.applyToMesh(root);
  root.metadata = {
    ...(root.metadata ?? {}),
    editorActorOrigin: true,
    editorPickProxy: true,
  };
  root.visibility = 0;
  root.isVisible = actor.visible;
  root.isPickable = !actor.locked;
  return root;
}

function visualIsPickable(mesh: AbstractMesh, locked: boolean): boolean {
  if (
    (mesh.metadata as { editorUnpickable?: boolean } | null)?.editorUnpickable
  ) {
    return false;
  }
  if (isSkyboxMesh(mesh) || isColliderVisualMesh(mesh)) return false;
  return !locked;
}

function cableVisualTransform(actor: SerializedActor, component: SerializedComponent): SerializedTransform {
  const local = component.transform ?? identitySerializedTransform();
  if (component.classId !== "CableComponent" || !component.parentId) return local;
  const byId = new Map(actor.components.map((entry) => [entry.id, entry]));
  const matrix = authoredTransformMatrix(local);
  const visited = new Set([component.id]);
  let parent = byId.get(component.parentId);
  // A non-visual SceneComponent has no Babylon node: retain its transform in
  // the cable's local transform up to the nearest actual visual parent.
  while (parent && !VISUAL_COMPONENT_CLASS_IDS.has(parent.classId) && !visited.has(parent.id)) {
    visited.add(parent.id);
    matrix.multiplyToRef(authoredTransformMatrix(parent.transform ?? identitySerializedTransform()), matrix);
    parent = parent.parentId ? byId.get(parent.parentId) : undefined;
  }
  const position = new Vector3(), rotation = new Quaternion(), scale = new Vector3();
  if (!matrix.decompose(scale, rotation, position)) return local;
  return { position: [position.x, position.y, position.z], rotation: [rotation.x, rotation.y, rotation.z, rotation.w], scale: [scale.x, scale.y, scale.z] };
}

function createActorOriginHierarchy(
  scene: Scene,
  actor: SerializedActor,
  assets?: MeshAssetContext,
  allActors?: SceneActorSource,
): Mesh {
  const root = createOriginRootMesh(scene, actor);
  const visuals = visualComponentsOf(actor, allActors);
  const componentsById = new Map(
    actor.components.map((component) => [component.id, component]),
  );
  const meshes = new Map<string, Mesh>();
  let retainedBitmapBytes = assets?.retainedTextBitmapBytes ?? 0;
  try {
    for (const component of visuals) {
      const mesh = createMeshForComponent(
        scene,
        editorComponentMeshName(actor.id, component.id),
        actor,
        component,
        { ...assets, retainedTextBitmapBytes: retainedBitmapBytes },
        allActors,
      );
      mesh.parent = root;
      retainedBitmapBytes += text2DBitmapBytes(mesh);
      applySerializedTransform(
        mesh,
        cableVisualTransform(actor, component),
      );
      mesh.isVisible = actor.visible;
      // Locking comes with the actor's flags (`applyActorTransform`), which note what they turn off.
      mesh.isPickable = visualIsPickable(mesh, false);
      syncPooledLeafFlags(mesh);
      meshes.set(component.id, mesh);
    }
    const fogBindings = new Map<string, { transforms: SerializedTransform[]; error?: string }>(
    [...fogVolumeBindings(actor.components), ...decalBindings(actor.components), ...reflectionProbeBindings(actor.components)].map((binding) => [binding.id, binding]));
    for (const component of visuals) {
      const mesh = meshes.get(component.id);
      if (!mesh) continue;
      const fogBinding = fogBindings.get(component.id);
      if (fogBinding) {
        syncFogVolumeGuideAttachments(mesh, root, fogBinding, actor.visible);
        continue;
      }
      const parentId = parentVisualComponentId(component, meshes, componentsById);
      const parent = parentId ? meshes.get(parentId) : undefined;
      // The link that would close a component parent cycle attaches to the root.
      const socket = parent ? attachmentParentFor(parent) : undefined;
      mesh.parent = socket && socket !== mesh && !socket.isDescendantOf(mesh) ? socket : root;
    }
    const helperIcon = helperBillboardIconOf(actor);
    if (helperIcon && !visuals.some(isBillboardComponent)) {
      const billboard = createEditorBillboard(
        scene,
        editorComponentMeshName(actor.id, EDITOR_HELPER_BILLBOARD_ID),
        helperIcon,
      );
      applyEditorBillboardFromActor(billboard, actor);
      billboard.isVisible = actor.visible;
      billboard.isPickable = visualIsPickable(billboard, actor.locked);
      billboard.parent = root;
      syncEditorBillboardParentScale(billboard);
    }
    return root;
  } catch (error) {
    root.dispose();
    throw error;
  }
}

/** Build the Babylon mesh for an actor's first renderable component. */
export function createActorMesh(
  scene: Scene,
  actor: SerializedActor,
  assets?: MeshAssetContext,
  allActors?: SceneActorSource,
): Mesh {
  const mesh = createUnboundActorMesh(scene, actor, assets, allActors);
  editorActorRoots.add(mesh);
  const parts = isEditorActorOrigin(mesh) ? visualMeshesOfActorRoot(mesh) : null;
  for (const component of visualComponentsOf(actor, allActors)) {
    const visual = parts ? parts.find(({ name }) => name === editorComponentMeshName(actor.id, component.id)) : mesh;
    if (visual) nameVisual(visual, actor.id, component.id);
    if (!parts) break;
  }
  try {
    applyAuthoredActorMaterialInstances(mesh, actor, assets);
    return mesh;
  } catch (error) { mesh.dispose(); throw error; }
}

/** Reused by full loads, incremental edits and model adoption. */
export function applyAuthoredActorMaterialInstances(
  root: Mesh,
  actor: SerializedActor,
  assets?: MeshAssetContext,
  onPublished?: () => void,
): void {
  const parts = isEditorActorOrigin(root) ? visualMeshesOfActorRoot(root) : [root];
  for (const component of visualComponentsOf(actor)) {
    // A decal's visual is the editor's guide around its box; the decal pass draws its Material, its own values included.
    // Drawn with that Material, the guide would sample the scene depth attached to the pass drawing it.
    if (component.classId === "DecalComponent") continue;
    const visual = isEditorActorOrigin(root)
      ? parts.find((mesh) => mesh.name === editorComponentMeshName(actor.id, component.id)) : root;
    if (!visual) continue;
    const text = component.classId === "2DTextComponent" || component.classId === "2DRichTextComponent";
    // A 2D Material or Panel draws only a User Interface Material: another's saved values make no instance.
    const guid = component.properties.materialGuid;
    const userInterface = component.classId === "2DMaterialComponent" || component.classId === "2DPanelComponent";
    const shared = userInterface && component.materialInstance && typeof guid === "string"
      ? assets?.resolveMaterial?.(guid, { scene: visual.getScene(), unlit: true }) : null;
    const declined = !!shared && !acceptsUserInterfaceMaterial(shared);
    applyAuthoredMaterialInstance(visual, declined ? { ...component, materialInstance: undefined } : component, assets, {
      unlit: text || component.classId.startsWith("2D"), onPublished,
      ...(text ? { apply: (material: import("@babylonjs/core/Materials/material").Material) => refreshText2DMaterials(visual, {
        ...assets, resolveMaterial: (guid, options) => guid === component.properties.materialGuid
          ? material : assets?.resolveMaterial?.(guid, options) ?? null,
      }) } : {}),
    });
  }
}

function createUnboundActorMesh(
  scene: Scene,
  actor: SerializedActor,
  assets?: MeshAssetContext,
  allActors?: SceneActorSource,
): Mesh {
  if (needsOriginRoot(actor, allActors)) {
    return createActorOriginHierarchy(scene, actor, assets, allActors);
  }
  const name = editorMeshName(actor.id);
  const meshComponent = actor.components.find(
    (component) => component.classId === "MeshComponent",
  );
  const spriteComponent = actor.components.find(
    (component) => component.classId === "SpriteComponent",
  );
  const tilemapComponent = actor.components.find(
    (component) => component.classId === "TilemapComponent",
  );
  const skyboxComponent = actor.components.find(
    (component) => component.classId === "SkyboxComponent",
  );
  const text3dComponent = visualComponentsOf(actor, allActors).find(
    (component) => component.classId === "Text3DComponent",
  );
  const text2dComponent = actor.components.find(
    (component) =>
      component.classId === "2DTextComponent" ||
      component.classId === "2DRichTextComponent",
  );
  const overlayPlane = visualComponentsOf(actor, allActors).find(
    (component) =>
      isUIControl2DClass(component.classId) ||
      component.classId === "2DJoystickComponent" ||
      component.classId === "2DPainterComponent" ||
      component.classId === "2DTextureComponent" ||
      component.classId === "2DMaterialComponent" ||
      component.classId === "2DPanelComponent" ||
      component.classId === "2DBackgroundBlurComponent" ||
      component.classId === "2DButtonComponent",
  );
  if (!meshComponent) {
    if (spriteComponent) {
      return createSpriteComponentMesh(scene, name, spriteComponent, assets);
    }
    if (tilemapComponent) {
      return createTilemapComponentMesh(scene, name, tilemapComponent, assets);
    }
    if (skyboxComponent) {
      return createMeshForComponent(scene, name, actor, skyboxComponent, assets);
    }
    if (text3dComponent) {
      return createMeshForComponent(scene, name, actor, text3dComponent, assets, allActors);
    }
    if (text2dComponent) {
      return createMeshForComponent(scene, name, actor, text2dComponent, assets);
    }
    if (overlayPlane) {
      return createMeshForComponent(scene, name, actor, overlayPlane, assets, allActors);
    }
    if (
      actor.components.some((component) => component.classId === "2DButtonComponent") &&
      visualComponentsOf(actor, allActors).length === 0 &&
      helperBillboardIconOf(actor) === null
    ) {
      const hidden = createOriginRootMesh(scene, actor);
      hidden.metadata = { ...(hidden.metadata ?? {}), editorUnpickable: true };
      hidden.isPickable = false;
      return hidden;
    }
  }
  const assetGuid = stringProp(meshComponent?.properties.assetGuid);
  if (assetGuid) {
    const root = createModelActorRoot(scene, name);
    if (meshComponent) attachMeshCollisionDashes(root, meshComponent, assets);
    return root;
  }
  const icon = parseEditorBillboardIcon(editorMeshKindOf(actor, assets, allActors));
  if (icon) {
    const mesh = createEditorBillboard(scene, name, icon);
    applyEditorBillboardFromActor(mesh, actor);
    return mesh;
  }
  const meshKind =
    typeof meshComponent?.properties.meshKind === "string"
      ? meshComponent.properties.meshKind
      : null;
  const primitive = createPooledPrimitiveVisual(scene, name, meshKind) ?? createPrimitiveMesh(scene, name, meshKind);
  if (meshComponent) attachMeshCollisionDashes(primitive, meshComponent, assets);
  return primitive;
}

function childMeshesOf(mesh: Mesh): Mesh[] {
  return mesh.getChildMeshes().filter((child): child is Mesh => child instanceof Mesh);
}

export function applySerializedTransform(
  mesh: Mesh,
  transform: SerializedTransform,
): void {
  const [px, py, pz] = transform.position;
  const [rx, ry, rz, rw] = transform.rotation;
  const [sx, sy, sz] = transform.scale;
  mesh.position.set(px, py, pz);
  if (!mesh.rotationQuaternion) {
    mesh.rotationQuaternion = new Quaternion(rx, ry, rz, rw);
  } else {
    mesh.rotationQuaternion.set(rx, ry, rz, rw);
  }
  mesh.scaling.set(sx, sy, sz);
}

export function isEditorActorOrigin(mesh: Mesh): boolean {
  return Boolean(
    (mesh.metadata as { editorActorOrigin?: boolean } | null)?.editorActorOrigin,
  );
}

/** Every actor root `createActorMesh` built: what is written for one actor's visual stops at another's (a child actor). */
const editorActorRoots = new ObjectMarks<Node>();
/** Meshes the editor's actor or component visibility hid below a part; showing the part again turns on these alone. */
const hiddenWithEditorPart = new WeakSet<AbstractMesh>();
/** Meshes a locked actor made unpickable below a part; unlocking it makes these alone pickable again. */
const lockedWithEditorPart = new WeakSet<AbstractMesh>();

/** Whether the editor's actor or component visibility hides `mesh`, which another owner (Show Outlines) must not show. */
export function hiddenByEditorVisibility(mesh: AbstractMesh): boolean {
  return hiddenWithEditorPart.has(mesh);
}

/**
 * Visits the meshes below `part` that draw for it: every descendant, except another actor's root and what it holds
 * (a child actor keeps its own visibility), a node `stop` names (another component part attached below this one) and
 * what it holds, and a particle emitter, which its system owns, as Play's `setPlayVisualVisibility` skips. Parents
 * are visited before their children.
 */
function forEachPartDescendant(part: Node, stop: ((node: Node) => boolean) | null, visit: (mesh: AbstractMesh) => void): void {
  const pending = part.getChildren();
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (editorActorRoots.has(node) || stop?.(node) || node.name.startsWith("particleEmitter:")) continue;
    if (node instanceof AbstractMesh) visit(node);
    pending.push(...node.getChildren());
  }
}

/**
 * Babylon inherits neither `isVisible` nor `isPickable`, and much of what a part draws is its children: a 2D Text's
 * glyphs, a control's track, thumb and label, a joystick's thumb, tilemap chunks, a volume's outline. Hides those with
 * the part, and takes a locked actor's from under the pointer; showing or unlocking turns on only what this turned off,
 * so what another owner turned off stays off. A Show Outlines guide frame counts as hidden here even when already off,
 * so turning Show Outlines on cannot show it on a hidden part (`hiddenByEditorVisibility`). Only the two flags are
 * written: a text's pick plane keeps its zero `visibility`, and controls switch their own parts with `setEnabled`. LOD
 * levels draw for their master, which owns their flags.
 */
function applyPartDescendantFlags(part: Node, visible: boolean, locked: boolean, stop: ((node: Node) => boolean) | null): void {
  forEachPartDescendant(part, stop, (mesh) => {
    if (mesh instanceof Mesh && mesh.isBlocked) return;
    if (!locked) {
      if (lockedWithEditorPart.delete(mesh)) mesh.isPickable = true;
    } else if (mesh.isPickable) {
      mesh.isPickable = false;
      lockedWithEditorPart.add(mesh);
    }
    if (visible) {
      if (hiddenWithEditorPart.delete(mesh)) mesh.isVisible = true;
      return;
    }
    if (!mesh.isVisible && !isEditorGuideFrame(mesh)) return;
    mesh.isVisible = false;
    hiddenWithEditorPart.add(mesh);
  });
}

function applyModelPlaceholderVisibility(mesh: Mesh, actor: SerializedActor, visible: boolean, stop: ((node: Node) => boolean) | null): void {
  hideModelPlaceholder(mesh);
  forEachPartDescendant(mesh, stop, (child) => {
    // LOD levels stay unpickable; their master owns visibility and picking.
    if (child instanceof Mesh && child.isBlocked) return;
    // Parts that reuse a glTF mesh load as InstancedMeshes, each with its own flags.
    child.isVisible = visible;
    child.isPickable = visualIsPickable(child, actor.locked);
  });
}

/** Components whose authored Cast Shadows and Receive Shadows reach their visual (`applyComponentShadowParticipation`). */
const CASTER_COMPONENT_CLASS_IDS: ReadonlySet<string> = new Set(["MeshComponent", "CableComponent", "SpriteComponent", "TilemapComponent", "Text3DComponent"]);

export function applyActorTransform(mesh: Mesh, actor: SerializedActor): void {
  if (!isEditorActorOrigin(mesh)) {
    const visual = actor.components.find((entry) => supportsOverlayVisualStyle(entry.classId));
    if (visual) applyOverlayVisualStyle(mesh, visual.properties);
  }
  const caster = actor.components.find((entry) => CASTER_COMPONENT_CLASS_IDS.has(entry.classId));
  if (caster && !isEditorActorOrigin(mesh)) {
    applyComponentShadowParticipation(mesh, caster);
    if (caster.classId === "MeshComponent") applyOccluderProperty(mesh, caster.properties.occluder);
  }
  if (mesh.isWorldMatrixFrozen) mesh.unfreezeWorldMatrix();
  applySerializedTransform(mesh, actor.transform);
  const origin = isEditorActorOrigin(mesh);
  if (origin) {
    mesh.visibility = 0;
  }
  applyWorldVisualGroup(mesh, actor, (node) => isOtherEditorVisual(node, mesh) && !node.name.startsWith(`${mesh.name}${EDITOR_COMPONENT_MESH_SEP}`));
  if (isEditorBillboardMesh(mesh)) {
    applyEditorBillboardPass(mesh);
  }
  if (isSkyboxMesh(mesh)) {
    mesh.renderingGroupId = RENDERING_GROUP.background;
  }
  if (isEditorModelPlaceholder(mesh)) {
    applyModelPlaceholderVisibility(mesh, actor, actor.visible, null);
    return;
  }
  // A Scene Layer component its laid-out Visibility hides (`OverlayLayoutEntry.drawn`) carries `visible: false`.
  const componentDrawn = (component: SerializedComponent) => component.properties.visible !== false;
  mesh.isVisible = actor.visible && (origin || visualComponentsOf(actor).every(componentDrawn));
  mesh.isPickable = visualIsPickable(mesh, actor.locked);
  syncPooledLeafFlags(mesh);
  if (!origin) {
    applyPartDescendantFlags(mesh, mesh.isVisible, actor.locked, null);
    return;
  }
  const hiddenParts = new Set(actor.components.filter((component) => !componentDrawn(component)).map((component) => editorComponentMeshName(actor.id, component.id)));
  const environmentRoots = new Set(actor.components
    .filter((entry) => entry.classId === "LandscapeComponent" || entry.classId === "FoliageComponent")
    .map((entry) => editorComponentMeshName(actor.id, entry.id)));
  // The actor's component parts (and helper billboard): what one draws stops at another attached below it.
  const partNames = new Set([...actor.components.map((component) => editorComponentMeshName(actor.id, component.id)),
    editorComponentMeshName(actor.id, EDITOR_HELPER_BILLBOARD_ID)]);
  const otherPart = (node: Node) => partNames.has(node.name);
  // The actor's own descendants: a child actor attached below one of its parts keeps its own visibility.
  forEachPartDescendant(mesh, null, (child) => {
    if (!(child instanceof Mesh)) return;
    const environmentRoot = child.metadata?.landscapeRoot ?? child.metadata?.foliageRoot;
    if (environmentRoot && environmentRoots.has(environmentRoot.name)) {
      child.isVisible = actor.visible;
      child.isPickable = actor.visible && !actor.locked;
      return;
    }
    if (isEditorBillboardMesh(child)) {
      applyEditorBillboardPass(child);
      syncEditorBillboardParentScale(child);
    }
    if (isEditorModelPlaceholder(child)) {
      applyModelPlaceholderVisibility(child, actor, actor.visible && !hiddenParts.has(child.name), otherPart);
      return;
    }
    if (!isDirectComponentPart(child.name)) return;
    child.isPickable = visualIsPickable(child, actor.locked);
    // A part's own sub-meshes named like parts (a Layer Component's canvas, a joystick's thumb) draw with their part.
    if (partNames.has(child.name)) {
      child.isVisible = actor.visible && !hiddenParts.has(child.name);
      // Landscape and Foliage chunks follow the actor above; Foliage switches its own instances.
      if (!environmentRoots.has(child.name)) applyPartDescendantFlags(child, child.isVisible, actor.locked, otherPart);
    }
    syncPooledLeafFlags(child);
  });
}

export function applyComponentChildTransforms(
  mesh: Mesh,
  actor: SerializedActor,
): void {
  if (!isEditorActorOrigin(mesh)) return;
  const fogBindings = new Map<string, { transforms: SerializedTransform[]; error?: string }>(
    [...fogVolumeBindings(actor.components), ...decalBindings(actor.components), ...reflectionProbeBindings(actor.components)].map((binding) => [binding.id, binding]));
  for (const component of visualComponentsOf(actor)) {
    const childName = editorComponentMeshName(actor.id, component.id);
    const child = childMeshesOf(mesh).find((entry) => entry.name === childName);
    if (!child) continue;
    if (supportsOverlayVisualStyle(component.classId)) applyOverlayVisualStyle(child, component.properties);
    if ((isEditorCameraModel(child) || component.classId === "CableComponent") && child.isWorldMatrixFrozen) child.unfreezeWorldMatrix();
    if (CASTER_COMPONENT_CLASS_IDS.has(component.classId)) applyComponentShadowParticipation(child, component);
    if (component.classId === "MeshComponent") applyOccluderProperty(child, component.properties.occluder);
    applySerializedTransform(
      child,
      cableVisualTransform(actor, component),
    );
    const fogBinding = fogBindings.get(component.id);
    if (fogBinding) syncFogVolumeGuideAttachments(child, mesh, fogBinding, actor.visible);
  }
}

/** A component's own visual (`...|<componentId>`), not a `:`-suffixed sub-part. */
function isDirectComponentPart(name: string): boolean {
  const pipe = name.indexOf(EDITOR_COMPONENT_MESH_SEP);
  return pipe >= 0 && !name.slice(pipe + 1).includes(":");
}

function isEditorPickProxy(mesh: Mesh): boolean {
  return Boolean(
    (mesh.metadata as { editorPickProxy?: boolean } | null)?.editorPickProxy,
  );
}

export function applyActorComponentSorting(root: Mesh, actor: SerializedActor, layers: readonly string[]): void {
  for (const component of actor.components) {
    if (component.classId !== "SpriteComponent" && component.classId !== "TilemapComponent") continue;
    const target = isEditorActorOrigin(root)
      ? visualMeshesOfActorRoot(root).find((mesh) => mesh.name === editorComponentMeshName(actor.id, component.id))
      : root;
    if (!target) continue;
    applyAuthoredComponentSorting(target, component, layers);
    const groupId = `${actor.id}|${component.id}`;
    for (const mesh of [target, ...tilemapLayerMeshes(target)]) {
      mesh.metadata = { ...(mesh.metadata ?? {}), sortingGroupId: groupId };
    }
  }
}

/** The visuals of the actor's own components (a child actor's belong to that actor), or its root where it has none. */
export function visualMeshesOfActorRoot(mesh: Mesh): Mesh[] {
  if (!isEditorActorOrigin(mesh)) return [mesh];
  const own = `${mesh.name}${EDITOR_COMPONENT_MESH_SEP}`;
  const parts = childMeshesOf(mesh).filter((child) => {
    if (isEditorPickProxy(child) || isEditorActorOrigin(child)) return false;
    return child.name.startsWith(own) && isDirectComponentPart(child.name);
  });
  return parts.length > 0 ? parts : [mesh];
}

export function shouldFreezeStaticWorldMatrix(mesh: Mesh): boolean {
  if (mesh.infiniteDistance) return false;
  if (isSkyboxMesh(mesh)) return false;
  if (mesh.billboardMode !== Mesh.BILLBOARDMODE_NONE) return false;
  if (mesh.name === GRID_MESH_NAME) return false;
  // Not Babylon's own mark in Play, which every new mesh carries when its first snapshot poses it.
  if (drawnWhateverTheViewOnPurpose(mesh)) return false;
  return true;
}

export function freezeStaticActorWorldMatrix(root: Mesh): void {
  for (const mesh of [root, ...visualMeshesOfActorRoot(root)]) {
    if (!shouldFreezeStaticWorldMatrix(mesh)) continue;
    mesh.freezeWorldMatrix();
  }
}

export function unfreezeActorWorldMatrix(root: Mesh): void {
  for (const mesh of [root, ...visualMeshesOfActorRoot(root)]) {
    if (mesh.isWorldMatrixFrozen) mesh.unfreezeWorldMatrix();
  }
}

/** `root` and the roots of the actors attached below it, parents first. */
function actorRootsUnder(root: Mesh): Mesh[] {
  return [root, ...root.getDescendants(false).filter((node): node is Mesh => editorActorRoots.has(node))];
}

/** Lets an actor and the ones attached to it move with `root`: a frozen matrix stays where it was made, whatever its parents do. */
export function unfreezeActorTree(root: Mesh): void {
  for (const actor of actorRootsUnder(root)) unfreezeActorWorldMatrix(actor);
}

/** Keeps the matrices of an actor and the ones attached to it as they are now, once a gesture that moved them ends. */
export function freezeActorTree(root: Mesh): void {
  for (const actor of actorRootsUnder(root)) freezeStaticActorWorldMatrix(actor);
}

export type EditorCableSyncOptions = {
  /** Live actor roots. With `simulate`, cables bind to the editor simulation. */
  rootForActor?: (actorId: string) => TransformNode | null | undefined;
  /** Scene gravity (default `DEFAULT_GRAVITY`). */
  gravity?: readonly number[];
  /** Simulate in the editor render loop instead of drawing a static rest shape. */
  simulate?: boolean;
};

/**
 * Apply cable properties and endpoints after a document apply. Static callers
 * (loads, thumbnails) draw the settled rest shape; editor viewports pass
 * `simulate` and live roots so `stepEditorCables` animates the cable.
 */
export function syncEditorCablePreviews(scene: Scene, actors: readonly SerializedActor[], options: EditorCableSyncOptions = {}): void {
  const bound = options.simulate ? new Set<string>() : null;
  if (!hasEditorCableMeshes(scene)) {
    if (bound) pruneEditorCables(scene, bound);
    return;
  }
  const gravity = options.gravity ?? DEFAULT_GRAVITY;
  const rootForActor = options.rootForActor;
  let actorsById: Map<string, SerializedActor> | null = null;
  let actorMatrix: ((actor: SerializedActor) => Matrix) | null = null;
  for (const actor of actors) for (const component of actor.components) {
    if (component.classId !== "CableComponent") continue;
    const name = editorComponentMeshName(actor.id, component.id);
    const mesh = findEditorCableMesh(scene, name, rootForActor?.(actor.id));
    if (!mesh) continue;
    const properties = parseCableProperties(component.properties);
    configureCableMesh(mesh, properties);
    actorsById ??= new Map(actors.map((entry) => [entry.id, entry]));
    const foundTarget = properties.targetActorId ? actorsById.get(properties.targetActorId) : actor;
    const targetActor = foundTarget ?? actor;
    // Without its Target Actor the end is measured from the cable itself, as in the game.
    const targetComponent = !foundTarget ? component : properties.targetComponentId
      ? targetActor.components.find((entry) => entry.id === properties.targetComponentId || entry.sourceId === properties.targetComponentId)
      : properties.targetActorId ? undefined : component;
    if (bound && rootForActor) {
      const self = targetComponent === component;
      const endNode = self ? mesh : rootForActor(targetActor.id);
      if (endNode && !endNode.isDisposed()) {
        const endLocal = !self && targetComponent
          ? Vector3.TransformCoordinates(Vector3.FromArray(properties.endPosition), authoredTransformMatrix(authoredComponentActorTransform(targetActor, targetComponent))).asArray()
          : properties.endPosition;
        bindEditorCable(mesh, { endNode, endLocal, gravity, endActorId: self ? undefined : targetActor.id, rootForActor });
        bound.add(name);
        continue;
      }
    }
    actorMatrix ??= authoredActorMatrices(actors);
    const target = targetComponent
      ? authoredTransformMatrix(authoredComponentActorTransform(targetActor, targetComponent)).multiply(actorMatrix(targetActor))
      : actorMatrix(targetActor);
    const cableWorld = authoredTransformMatrix(authoredComponentActorTransform(actor, component)).multiply(actorMatrix(actor));
    if (Math.abs(cableWorld.determinant()) < 1e-12) continue;
    const end = Vector3.TransformCoordinates(Vector3.FromArray(properties.endPosition), target);
    const start = Vector3.TransformCoordinates(Vector3.Zero(), cableWorld);
    updateCablePreview(mesh, [end.x, end.y, end.z], [start.x, start.y, start.z], gravity);
  }
  if (bound) pruneEditorCables(scene, bound);
}

/** Every MeshComponent that names a Model, in component order: each loads into its own placeholder. */
export function modelMeshComponentsOf(actor: SerializedActor): Array<{ component: SerializedComponent; guid: string }> {
  return actor.components.flatMap((component) => {
    const guid = component.classId === "MeshComponent" ? component.properties.assetGuid : undefined;
    return typeof guid === "string" && guid.length > 0 ? [{ component, guid }] : [];
  });
}

/** GLB instantiate target for a model MeshComponent: its child under an origin, else the actor root. */
export function editorModelLoadTarget(
  root: Mesh,
  actor: SerializedActor,
  component: SerializedComponent,
): Mesh {
  if (!isEditorActorOrigin(root)) return root;
  const name = editorComponentMeshName(actor.id, component.id);
  return visualMeshesOfActorRoot(root).find((mesh) => mesh.name === name) ?? root;
}


/** Full rebuild of the editor scene; `EditorSceneSync` does incremental work. */
export function applySceneToBabylonScene(
  scene: Scene,
  sceneData: SerializedScene,
  assets?: MeshAssetContext,
): void {
  const layout = resolveOverlayLayout(sceneData.actors, { textureSize: guid => assets?.texturePixelSizes?.get(guid), text: overlayLayoutTextOf(assets) });
  sceneData = { ...sceneData, actors: layout.actors };
  clearSceneMeshes(scene);

  const meshAssets: MeshAssetContext = {
    ...(assets ?? {}),
    modelSources: installModelSources(assets ?? {}),
    drawMeshCollision:
      assets?.drawMeshCollision ?? sceneData.settings.physicsWorld !== "2d",
  };

  const meshes = new Map<string, Mesh>();
  const loadBinding = {
    slotAnimEpoch: new Map<number, number>(),
    slotPoseClips: new Map(),
    slotAnimLoads: new Map<number, Promise<void>>(),
    modelBytes: meshAssets.modelBytes,
    modelSources: meshAssets.modelSources,
    modelPayloads: meshAssets.modelPayloads,
    modelClipAnimationGuids: meshAssets.modelClipAnimationGuids,
    retargetAnimationLoads: meshAssets.retargetAnimationLoads,
  };
  let loadSlot = 0;
  const actorIndex = new SceneActorIndex(sceneData.actors);
  for (const actor of sceneData.actors) {
    const mesh = createActorMesh(scene, actor, meshAssets, actorIndex);
    applyActorTransform(mesh, actor);
    applyActorComponentSorting(mesh, actor, assets?.sortingLayers ?? ["Background", "Default", "Foreground", "UI"]);
    meshes.set(actor.id, mesh);
    for (const { component, guid } of modelMeshComponentsOf(actor)) {
      const bytes = meshAssets.modelSources?.get(guid);
      if (!bytes) continue;
      void beginSlotModelAnimLoad(
        scene,
        loadBinding,
        ++loadSlot,
        guid,
        bytes,
        editorModelLoadTarget(mesh, actor, component),
        () => {
          applyActorTransform(mesh, actor);
          applyAuthoredActorMaterialInstances(mesh, actor, meshAssets);
        },
      );
    }
  }

  for (const actor of sceneData.actors) {
    const parentId = actor.parentId !== actor.id ? actor.parentId : null;
    if (!parentId) continue;
    const mesh = meshes.get(actor.id);
    const parent = meshes.get(parentId);
    if (mesh && parent) {
      mesh.parent = parent;
    }
  }

  syncEditorCablePreviews(scene, sceneData.actors, { gravity: sceneData.settings.gravity });
  applyEditorLayoutClips(scene, layout.entries);
  for (const mesh of meshes.values()) {
    freezeStaticActorWorldMatrix(mesh);
  }

  syncAuthoredIllumination(scene, sceneData, {
    stealActiveCamera: true,
    assets,
  });
}
