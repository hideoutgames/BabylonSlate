import { applyOccluderProperty } from "./view-occlusion";
import { createPooledPrimitiveVisual } from "./pooled-primitive-visual";
import { createWaterMesh } from "./water-mesh";
import { builtInWaterMaterial } from "./water-template";
import { createWaterRemovalMesh } from "./water-removal-mesh";
import { createCableMesh } from "./cable-mesh";
import { createDynamicRuntimeMesh } from "./dynamic-runtime-mesh";
import { createMirrorSurfaceMesh } from "./mirrors";
import { createPortalSurfaceMesh } from "./portals";
import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { createEnginePlane } from "./engine-primitives";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  DEFAULT_SORTING_LAYERS,
  parseSkyboxProperties,
  OVERLAY_SURFACE_SIZE,
  parseMirrorProperties,
  parseOverlayPanelProperties,
  type PlayMeshKind,
  type SpriteLook,
  type SurfaceShadingMode,
  type Text2DProperties,
  type Text3DProperties,
} from "@haptic/core";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { ejectPlaySprite } from "./anim-apply";
import { parseColliderProperties, type AuthoredColliderShape } from "@haptic/physics";
import {
  applyAlbedoTexture,
  applyTilemapAlbedoTextures,
  spritePayloadFor,
  spritePixelsPerUnit,
} from "./mesh-assets";
import {
  createOverlayTextureQuad,
  applyUserInterfaceFallback,
} from "./overlay-texture-quad";
import { acceptsUserInterfaceMaterial } from "./user-interface-material";
import { markEmptySurface, markMaterialOnlySprite } from "./overlay-empty-surface";
import { createOverlayPanelMesh } from "./overlay-panel-mesh";
import {
  beginSlotModelAnimLoad,
  createModelActorRoot,
} from "./glb-anim";
import {
  applySerializedTransform,
  createPrimitiveMesh,
} from "./scene-loader";
import { createColliderVisualMesh } from "./collider-visual";
import { markLayerDepthVisual } from "./layer-depth-visuals";
import { nameVisual } from "./instance-parameters";
import {
  applyComponentSorting,
  applyWorldVisualGroup,
} from "./sorting";
import { spriteWorldSize } from "@haptic/assets";
import { sceneShadowController } from "./shadow-controller";
import { createSpriteQuad, isSpriteQuad } from "./sprite-quad";
import { applySpriteLook } from "./sprite-look";
import type { TilemapPayload } from "@haptic/assets";
import { attachBatchedSprite, batchedSpriteOf, sceneWorldSpriteBatching } from "./world-sprite-batcher";
import {
  createTilemapMeshes,
  worldTileSize,
} from "./tilemap-mesh";
import { createSkyboxMeshFor } from "./skybox";
import { createText3DMesh } from "./text3d-mesh";
import { createText2DMesh, text2DBitmapBytes } from "./text2d-mesh";
import { createJoystick2DMesh } from "./joystick2d-mesh";
import { createUIControl2DMesh } from "./ui-controls2d-mesh";
import { createPainter2DMesh } from "./painter2d-mesh";
import { applyOverlayVisualStyle } from "./overlay-visual-style";
import { backgroundBlurSettingsOf, createBackgroundBlurMesh } from "./overlay-background-blur";
import { SPRING_ARM_MESH_KIND } from "./spring-arm";
import { createLandscapeMesh } from "./landscape-mesh";
import { createFoliageMesh } from "./foliage-mesh";
import {
  partsNeedOrigin,
  playComponentMeshName,
  type AssignMeshCommand,
  type AssignMeshPart,
  type DeferredModelLoad,
  type PlayVisualTargets,
  type SnapshotSceneBinding,
} from "./snapshot-binding";
import {
  appliedPlayVisibilityOf,
  rememberComponentPartVisibility,
  setPlayVisualVisibility,
} from "./snapshot-visibility";
import { applyLoadedModelMaterials } from "./snapshot-materials";
import {
  applyPlayShadows,
  componentIlluminationOf,
  createPlayHelperMesh,
  setActorIllumination,
  type ComponentIllumination,
} from "./snapshot-illumination";
import { attachPlaySpringArms } from "./snapshot-spring-arms";
import {
  hiddenComponentIds,
  notePlayVisualAttachment,
  rememberPlayVisualAncestors,
  playVisualComponentsOf,
  rememberPlayVisualComponents,
  restoreComponentPoses,
  visualAssignmentOf,
} from "./snapshot-component-commands";

function applyPartTransform(mesh: Mesh, part: AssignMeshPart): void {
  applySerializedTransform(mesh, {
    position: part.position,
    rotation: part.rotation,
    scale: part.scale,
  });
}

/** A component's session copy of one Tilemap in its slot's `tilemapCopies`: another Tilemap assigned to it has its own. */
export const tilemapCopyKey = (componentId: string, assetGuid: string): string => `${componentId}|${assetGuid}`;

/**
 * The cells a Play Tilemap component draws: its session copy (Set Tile, `setTilemapCells`), else the installed asset's.
 * Copies live per slot and component, so another actor drawing the asset keeps the authored cells.
 */
export function playTilemapOf(binding: SnapshotSceneBinding, slotId: number, componentId: string | undefined, assetGuid: string): TilemapPayload | undefined {
  return (componentId ? binding.tilemapCopies.get(slotId)?.get(tilemapCopyKey(componentId, assetGuid)) : undefined) ?? binding.tilemaps?.get(assetGuid);
}

const DEFAULT_SPRITE_LOOK: SpriteLook = Object.freeze({ tint: [1, 1, 1, 1], flipX: false, flipY: false }) as SpriteLook;

/**
 * Every Sprite visual of the slot draws with its component's look (`binding.spriteLooks`), white and unflipped without
 * one, whenever the visual is built or an `assignMesh` reuses it.
 */
function applyPlaySpriteLooks(root: Mesh, slotId: number, binding: SnapshotSceneBinding): void {
  const looks = binding.spriteLooks.get(slotId);
  const components = playVisualComponentsOf(root);
  const targets: Array<[string | undefined, Mesh]> = components ? [...components] : [[binding.primaryComponentIds.get(slotId), root]];
  for (const [componentId, mesh] of targets) {
    if (!batchedSpriteOf(mesh) && !isSpriteQuad(mesh) && !(componentId && looks?.has(componentId))) continue;
    applySpriteLook(mesh, (componentId && looks?.get(componentId)) || DEFAULT_SPRITE_LOOK);
  }
}

/** Replay primary/part sorting whenever a snapshot visual is reconstructed. */
export function applyPlayVisualSorting(root: Mesh, slotId: number, binding: SnapshotSceneBinding): void {
  const primary = binding.meshSorting.get(slotId);
  const parts = binding.meshParts.get(slotId);
  const shadows = sceneShadowController(root.getScene());
  // A batched sprite that casts shadows leaves its batch: the shadow depth pass would draw the batch's raw unit quad.
  const sortSprite = (target: AbstractMesh, casts: boolean, receiveShadows: boolean, shadingMode: SurfaceShadingMode) => {
    const batched = batchedSpriteOf(target);
    if (!batched) return;
    if (casts) ejectPlaySprite(binding, slotId, target);
    else batched.setSorting({ receiveShadows, shadingMode });
  };
  if (partsNeedOrigin(parts)) {
    for (const part of parts ?? []) {
      const target = root.getChildMeshes().find((mesh) => mesh.name === playComponentMeshName(slotId, part.componentId));
      if (target) {
        shadows.setParticipation(target, part);
        applyOccluderProperty(target, part.occluder);
        sortSprite(target, part.castShadows !== false, part.receiveShadows !== false, part.shadingMode ?? "2d");
      }
    }
  } else if (parts?.[0]) {
    shadows.setParticipation(root, parts[0]);
    applyOccluderProperty(root, parts[0].occluder);
    sortSprite(root, parts[0].castShadows !== false, parts[0].receiveShadows !== false, parts[0].shadingMode ?? primary?.shadingMode ?? "2d");
  } else if (primary?.castShadows !== undefined) {
    // The optimized actor mesh draws its one component: an unlit visual's class default casts none.
    shadows.setParticipation(root, { castShadows: primary.castShadows, receiveShadows: primary.receiveShadows });
    applyOccluderProperty(root, primary.occluder);
    sortSprite(root, primary.castShadows, primary.receiveShadows !== false, primary.shadingMode ?? "2d");
  } else {
    // No participation: a mesh casts by default.
    sortSprite(root, true, true, primary?.shadingMode ?? "2d");
  }
  applyPlaySpriteLooks(root, slotId, binding);
  const layers = binding.sortingLayers ?? DEFAULT_SORTING_LAYERS;
  const actorId = primary?.actorGuid ?? `actor-${slotId}`;
  if (partsNeedOrigin(parts)) {
    for (const part of parts ?? []) {
      if (part.meshKind !== "sprite" && part.meshKind !== "tilemap" && part.sortingLayer == null && part.orderInLayer == null) continue;
      const target = root.getChildMeshes().find((mesh) => mesh.name === playComponentMeshName(slotId, part.componentId));
      if (target) applyComponentSorting(target, layers, part.sortingLayer ?? "Default", part.orderInLayer ?? 0, `${actorId}|${part.componentId}`);
    }
    return;
  }
  const part = parts?.[0];
  const kind = binding.meshKinds.get(slotId);
  if (kind !== "sprite" && kind !== "tilemap" && primary?.sortingLayer == null && primary?.orderInLayer == null) return;
  applyComponentSorting(root, layers, part?.sortingLayer ?? primary?.sortingLayer ?? "Default",
    part?.orderInLayer ?? primary?.orderInLayer ?? 0,
    `${actorId}|${binding.primaryComponentIds.get(slotId) ?? part?.componentId ?? ""}`);
}

/**
 * How `createPlayMesh` makes the visual of every mesh kind a component can have (`PlayMeshKind`): a branch of its own, a
 * helper node, or a primitive or Model. A new kind has no answer here until `createPlayMesh` builds it, so it fails the
 * type check.
 */
const PLAY_MESH_BUILDS: Readonly<Record<PlayMeshKind, "branch" | "helper" | "primitive">> = {
  mesh: "primitive",
  camera: "helper", audio: "helper", particle: "helper", rigidbody: "helper", [SPRING_ARM_MESH_KIND]: "helper", renderTargetCapture: "helper",
  light: "helper", "light:hemispheric": "helper",
  collider: "branch", landscape: "branch", foliage: "branch", dynamicRuntimeMesh: "branch", cable: "branch", mirror: "branch", portal: "branch",
  sprite: "branch", tilemap: "branch", skybox: "branch", text3d: "branch", layercomponent: "branch", water: "branch", waterRemoval: "branch",
  "2dlayout": "branch", "2dpostprocesspanel": "branch", "2dcontrol": "branch", "2djoystick": "branch", "2dpainter": "branch", "2dbackgroundblur": "branch",
  "2dbutton": "branch", "2dmaterial": "branch", "2dtexture": "branch", "2dpanel": "branch", "2dtext": "branch", "2drichtext": "branch",
};
const HELPER_MESH_KINDS: ReadonlySet<string> = new Set(Object.entries(PLAY_MESH_BUILDS).flatMap(([kind, build]) => build === "helper" ? [kind] : []));

export function isPlayHelperMeshKind(
  meshKind: string | null | undefined,
): boolean {
  return !meshKind || HELPER_MESH_KINDS.has(meshKind) || meshKind.startsWith("light:");
}

/** Collider kinds only a 2D physics world accepts; every other kind parses as 3D. */
const PLAY_2D_COLLIDER_KINDS = new Set(["box2d", "circle", "capsule2d", "polygon", "chain", "sprite"]);

function parsePlayColliderShape(encoded: string): AuthoredColliderShape {
  try {
    const parsed = JSON.parse(encoded) as unknown;
    if (parsed && typeof parsed === "object" && "kind" in parsed) {
      // Authored rows (for example triangle-mesh vertices) normalize as in the editor visual.
      const world = PLAY_2D_COLLIDER_KINDS.has(String(parsed.kind)) ? "2d" : "3d";
      return parseColliderProperties({ shape: parsed }, world, { validation: "authoring" }).shape;
    }
  } catch {
    // Fall through to the default Collider box so Play still has a visible collider.
  }
  return parseColliderProperties({}, "3d").shape;
}

export function createPlayVisual(
  scene: Scene,
  slotId: number,
  binding: SnapshotSceneBinding,
  deferredModels?: DeferredModelLoad[],
  targets?: PlayVisualTargets,
): Mesh {
  const parts = binding.meshParts.get(slotId);
  const meshKind = binding.meshKinds.get(slotId);
  const assetGuid = binding.meshAssetGuids.get(slotId);
  const actorId = binding.meshSorting.get(slotId)?.actorGuid;
  if (!partsNeedOrigin(parts)) {
    const mesh = createPlayMesh(scene, slotId, meshKind, assetGuid, binding, undefined, undefined, undefined, deferredModels, undefined, targets);
    const componentId = binding.primaryComponentIds.get(slotId);
    if (actorId && componentId) nameVisual(mesh, actorId, componentId);
    if (componentId) {
      const style = binding.overlayStyles.get(slotId)?.get(componentId);
      if (style) applyOverlayVisualStyle(mesh, style);
      const components = new Map([[componentId, mesh]]);
      rememberPlayVisualComponents(mesh, components);
      rememberComponentPartVisibility(components, hiddenComponentIds(visualAssignmentOf(binding, slotId)));
    }
    restoreComponentPoses(binding, slotId, mesh);
    applyPlayVisualSorting(mesh, slotId, binding);
    return mesh;
  }
  // The origin only carries the actor's transform; its parts draw.
  const root = new Mesh(`actor-${slotId}`, scene);
  root.isVisible = false;
  root.metadata = { ...(root.metadata ?? {}), playActorOrigin: true };
  const meshes = new Map<string, Mesh>();
  const chains = new Map<string, TransformNode[]>();
  rememberPlayVisualAncestors(root, chains);
  const illumination: ComponentIllumination[] = [];
  let retainedBitmapBytes = text2DBitmapBytes(binding.meshes.get(slotId));
  try {
    for (const part of parts ?? []) {
      const child = createPlayMesh(
        scene,
        slotId,
        part.meshKind,
        part.meshAssetGuid,
        binding,
        playComponentMeshName(slotId, part.componentId),
        part.text3d,
        part.text2d,
        deferredModels,
        retainedBitmapBytes,
        targets,
        part.landscape,
        part.foliage,
        part.water,
        part.waterRemoval,
        part.cable,
        part.dynamicMesh,
        part.painter,
        part,
      );
      child.parent = root;
      if (actorId) nameVisual(child, actorId, part.componentId);
      const style = binding.overlayStyles.get(slotId)?.get(part.componentId);
      if (style) applyOverlayVisualStyle(child, style);
      retainedBitmapBytes += text2DBitmapBytes(child);
      applyPartTransform(child, part);
      meshes.set(part.componentId, child);
      const helper = componentIlluminationOf(child);
      if (helper) illumination.push(helper);
    }
    for (const part of parts ?? []) {
      const child = meshes.get(part.componentId);
      if (!child) continue;
      // The link that would close a component parent cycle attaches to the origin.
      const named = part.parentId ? meshes.get(part.parentId) : undefined;
      const parent = named && named !== child && !named.isDescendantOf(child) ? named : undefined;
      child.parent = parent ?? root;
      let attachment: TransformNode = child;
      const ancestors: TransformNode[] = [];
      chains.set(part.componentId, ancestors);
      for (const [index, transform] of (part.parentTransforms ?? []).entries()) {
        const ancestor = new TransformNode(`${child.name}-attachment`, scene);
        ancestors.push(ancestor);
        notePlayVisualAttachment(root, ancestor, part.parentIds?.[index]);
        ancestor.position.copyFromFloats(transform.position.x, transform.position.y, transform.position.z);
        ancestor.rotationQuaternion = new Quaternion(transform.rotation.x, transform.rotation.y, transform.rotation.z, transform.rotation.w);
        ancestor.scaling.copyFromFloats(transform.scale.x, transform.scale.y, transform.scale.z);
        ancestor.parent = parent ?? root;
        attachment.parent = ancestor;
        attachment = ancestor;
      }
    }
    attachPlaySpringArms(binding, root, slotId, parts ?? [], meshes);
    rememberComponentPartVisibility(meshes, hiddenComponentIds(visualAssignmentOf(binding, slotId)));
    if (illumination.length) setActorIllumination(root, illumination);
    if (!targets && illumination.some(helper => helper.light)) applyPlayShadows(scene);
    rememberPlayVisualComponents(root, meshes);
    restoreComponentPoses(binding, slotId, root);
    applyPlayVisualSorting(root, slotId, binding);
    return root;
  } catch (error) {
    root.dispose();
    throw error;
  }
}

export function createPlayMesh(
  scene: Scene,
  slotId: number,
  meshKind: string | null | undefined,
  assetGuid?: string | null,
  binding?: SnapshotSceneBinding,
  meshName?: string,
  partText3d?: Text3DProperties,
  partText2d?: Text2DProperties | AssignMeshCommand["text2d"],
  deferredModels?: DeferredModelLoad[],
  retainedBitmapBytes?: number,
  targets?: PlayVisualTargets,
  landscape?: import("@haptic/core").LandscapeProperties,
  foliage?: import("@haptic/core").FoliageProperties,
  water?: import("@haptic/core").WaterBodyProperties,
  waterRemoval?: import("@haptic/core").WaterRemovalProperties,
  cable?: import("@haptic/core").CableProperties & { simulationId?: number },
  dynamicMesh?: { meshId: number; update: import("@haptic/core").DynamicMeshUpdate },
  painter?: import("@haptic/core").Painter2DProperties,
  illuminationPart?: AssignMeshPart,
): Mesh {
  const name = meshName ?? `actor-${slotId}`;
  // A Scene Layer's Sprites and Tilemaps draw one design pixel per texel (`spritePixelsPerUnit`).
  const layerSpace = binding?.isOverlaySlot?.(slotId) === true;
  // A part carries its own Shading Mode; the slot's single visual, the command's.
  const shadingMode = (meshName === undefined ? binding?.meshSorting.get(slotId)?.shadingMode : illuminationPart?.shadingMode) ?? "2d";
  if (meshKind === "dynamicRuntimeMesh") return finishPlayWorldMesh(createDynamicRuntimeMesh(scene, name, dynamicMesh));
  // A layout container, a Post-Processing Panel and a Layer Component draw nothing themselves: an empty node carries
  // the pose (a Layer Component's quad, which the compositor owns, hangs from it).
  if (meshKind === "2dlayout" || meshKind === "2dpostprocesspanel" || meshKind === "layercomponent") {
    const mesh = new Mesh(name, scene);
    mesh.isPickable = false;
    return mesh;
  }
  if (meshKind === "2dbackgroundblur") {
    // A slot whose only visual is the blur draws it without an origin, and so without its part.
    const part = illuminationPart ?? binding?.meshParts.get(slotId)?.find((candidate) => candidate.meshKind === "2dbackgroundblur");
    return createBackgroundBlurMesh(scene, name, backgroundBlurSettingsOf(part?.backgroundBlur));
  }
  if (meshKind === "2dcontrol" && illuminationPart?.uiControl) return createUIControl2DMesh(scene, name, illuminationPart.uiControl, binding, illuminationPart.componentId);
  if (meshKind === "2djoystick") return createJoystick2DMesh(scene, name, illuminationPart?.joystick, binding);
  if (meshKind === "2dpainter") {
    const properties = painter ?? binding?.meshParts.get(slotId)?.find((part) => part.meshKind === "2dpainter" && (!meshName || playComponentMeshName(slotId, part.componentId) === meshName))?.painter;
    return createPainter2DMesh(scene, name, properties);
  }
  if (meshKind === "cable" && cable) {
    const mesh = createCableMesh(scene, name, cable, cable.simulationId, (id) => binding?.meshes.get(id));
    if (cable.materialGuid) mesh.material = binding?.resolveMaterial?.(cable.materialGuid, { scene }) ?? null;
    return finishPlayWorldMesh(mesh);
  }
  if (meshKind === "mirror") return finishPlayWorldMesh(createMirrorSurfaceMesh(scene, name, parseMirrorProperties(illuminationPart?.mirror)));
  if (meshKind === "portal" && illuminationPart?.portal) return finishPlayWorldMesh(createPortalSurfaceMesh(scene, name, { ...illuminationPart.portal, link: null }));
  if (meshKind === "waterRemoval" && waterRemoval) return createWaterRemovalMesh(scene, name, waterRemoval, { editor: false });
  if (meshKind === "water" && water) {
    const definition = assetGuid ? binding?.waters?.get(assetGuid) : undefined;
    const material = definition?.materialGuid ? binding?.resolveMaterial?.(definition.materialGuid) : null;
    return finishPlayWorldMesh(createWaterMesh(scene, name, water, definition, material ?? builtInWaterMaterial(scene)));
  }
  if (meshKind === "landscape" && landscape) return createLandscapeMesh(scene, name, landscape, binding);
  if (meshKind === "foliage" && foliage) return createFoliageMesh(scene, name, foliage, binding);
  if (meshKind === "tilemap" && assetGuid && binding?.tilemaps) {
    const tilemap = playTilemapOf(binding, slotId, illuminationPart?.componentId ?? binding.primaryComponentIds.get(slotId), assetGuid);
    const tilesets = binding.tilesets ?? new Map();
    if (tilemap && tilesets.size > 0) {
      const size = worldTileSize(tilemap, spritePixelsPerUnit(undefined, binding, layerSpace));
      const mesh = createTilemapMeshes(
        scene,
        name,
        tilemap,
        tilesets,
        size.width,
        size.height,
      );
      applyTilemapAlbedoTextures(mesh, scene, binding, undefined, shadingMode);
      return mesh;
    }
  }
  if (meshKind === "sprite") {
    const payload = spritePayloadFor(binding, assetGuid);
    const partComponentId = illuminationPart?.componentId ?? binding?.primaryComponentIds.get(slotId);
    if (batchesPlaySprite(scene, binding, slotId, partComponentId)) {
      const ppu = spritePixelsPerUnit(payload?.pixelsPerUnit, binding, layerSpace);
      const { width, height } = spriteWorldSize({ pixelsPerUnit: ppu, width: payload?.width, height: payload?.height });
      const pivot = payload?.pivot ?? { x: 0.5, y: 0.5 };
      const root = new Mesh(name, scene);
      attachBatchedSprite(root, {
        width,
        height,
        pivotX: pivot.x,
        pivotY: pivot.y,
        textureGuid: payload?.textureGuid ?? null,
        assets: binding,
        shadingMode,
      });
      return root;
    }
    const mesh = payload
      ? createSpriteQuad(
          scene,
          name,
          payload,
          spritePixelsPerUnit(payload.pixelsPerUnit, binding, layerSpace),
        )
      : createPrimitiveMesh(scene, name, "sprite");
    applyAlbedoTexture(mesh, scene, payload?.textureGuid, binding, { shadingMode });
    // No texture (no Sprite assigned yet, as before Begin Play sets one): Play draws no white placeholder. The quad
    // draws only a Material override or a texture bound later; a later Sprite assignment stages its textured quad.
    if (!payload?.textureGuid) markMaterialOnlySprite(mesh);
    // Sprite clip crossfades blend the slot's own visual (`resolvePlaySpriteSlot`);
    // a component part's quad must not take over that single tracked overlay.
    if (payload && binding && meshName === undefined) {
      if (!binding.spriteOverlays) binding.spriteOverlays = new Map();
      const overlay = createSpriteQuad(
        scene,
        `${name}-blend`,
        payload,
        spritePixelsPerUnit(payload.pixelsPerUnit, binding, layerSpace),
      );
      overlay.parent = mesh;
      overlay.visibility = 0;
      applyAlbedoTexture(overlay, scene, payload?.textureGuid, binding, { shadingMode });
      (targets?.spriteOverlays ?? binding.spriteOverlays).set(slotId, overlay);
    }
    return mesh;
  }
  if (meshKind === "2dpanel") {
    // A part slices for its own size; the slot's single panel, for the slot's.
    const own = illuminationPart?.overlayPanel;
    const props = (own ? { ...parseOverlayPanelProperties(own), destWidth: own.destWidth, destHeight: own.destHeight } : undefined) ??
      binding?.overlayPanelProps.get(slotId) ??
      parseOverlayPanelProperties({
        source: "texture",
        textureGuid: assetGuid,
      });
    const mesh = createOverlayPanelMesh(scene, name, props, binding);
    mesh.isPickable = false;
    return mesh;
  }
  if (
    meshKind === "2dtexture" ||
    meshKind === "2dmaterial" ||
    meshKind === "2dbutton"
  ) {
    if (meshKind === "2dtexture") {
      const mesh = createOverlayTextureQuad(scene, name, assetGuid, binding);
      mesh.isPickable = false;
      return mesh;
    }
    const mesh = createEnginePlane(name, { size: OVERLAY_SURFACE_SIZE }, scene);
    // A 2D Material, and a 2D Button (its current state's Material), draw only a User Interface Material; with none they draw nothing.
    applyUserInterfaceFallback(mesh);
    markEmptySurface(mesh);
    mesh.isPickable = meshKind === "2dbutton";
    if (assetGuid && binding?.resolveMaterial) {
      const compiled = binding.resolveMaterial(assetGuid, {
        scene,
        unlit: true,
      });
      if (acceptsUserInterfaceMaterial(compiled)) mesh.material = compiled;
    }
    return mesh;
  }
  // Text kinds carry their Font as the asset guid, so they precede the Model branch.
  if (meshKind === "text3d") {
    const fromPart =
      partText3d ??
      binding?.meshParts
        .get(slotId)
        ?.find(
          (part) => playComponentMeshName(slotId, part.componentId) === name,
        )?.text3d;
    const props = fromPart ?? binding?.text3dProps.get(slotId);
    return finishPlayWorldMesh(
      createText3DMesh(scene, name, props ?? {}, binding),
    );
  }
  if (meshKind === "2dtext" || meshKind === "2drichtext") {
    const fromPart =
      partText2d ??
      binding?.meshParts
        .get(slotId)
        ?.find(
          (part) => playComponentMeshName(slotId, part.componentId) === name,
        )?.text2d;
    const props = fromPart ?? binding?.text2dProps.get(slotId);
    const rich = meshKind === "2drichtext";
    // The slot still shows the text this one replaces, whose [wave] and [shake] must not start over.
    const shown = rich ? binding?.meshes.get(slotId) : undefined;
    return createText2DMesh(scene, name, props ?? {}, binding, {
      rich,
      isPaused: () => binding?.paused === true || binding?.heldText2DEffects.has(slotId) === true,
      replaces: shown?.name === name ? shown : shown?.getChildMeshes(false, (node) => node.name === name)[0] as Mesh | undefined,
      bitmapLimits: { retainedBytes: retainedBitmapBytes ?? text2DBitmapBytes(binding?.meshes.get(slotId)) },
    });
  }
  if (assetGuid) {
    const root = createModelActorRoot(scene, name);
    const bytes = binding?.modelSources?.get(assetGuid);
    const start: DeferredModelLoad = async (preparation) => {
      if (!bytes || !binding) {
        if (preparation) throw new Error(`Model ${assetGuid} source is not installed.`);
        return;
      }
      // Parts own independent native instances and preparation epochs. Only the
      // winning whole hierarchy publishes their animation lookup into the slot.
      const owner = preparation ? {
        ...binding, slotAnimEpoch: new Map(), slotAnimLoads: new Map(), slotPoseClips: new Map(),
        pendingAnimState: undefined, slotAnimReady: undefined,
      } : binding;
      await beginSlotModelAnimLoad(
        scene, owner, slotId, assetGuid, bytes, root,
        preparation ? undefined : () => {
          // Late glTF parts join an applied slot; unchanged samples are not
          // re-applied (for example while paused), so hide or show them now.
          const slotRoot = binding.meshes.get(slotId);
          const visible = slotRoot ? appliedPlayVisibilityOf(slotRoot) : undefined;
          if (slotRoot && visible !== undefined) setPlayVisualVisibility(binding, slotRoot, visible, true);
          binding.onVisualChanged?.(slotId);
        },
        preparation?.ownsLoad,
        (prepared) => applyLoadedModelMaterials(binding, slotId, assetGuid, prepared),
      );
    };
    if (deferredModels) deferredModels.push(start);
    else void start().catch(() => {});
    return finishPlayWorldMesh(root);
  }
  if (meshKind === "skybox") {
    return createSkyboxMeshFor(scene, name, binding?.skyboxProps.get(slotId) ?? parseSkyboxProperties(undefined), binding);
  }
  if (meshKind?.startsWith("collider:")) {
    return finishPlayWorldMesh(
      createColliderVisualMesh(
        scene,
        name,
        parsePlayColliderShape(meshKind.slice("collider:".length)),
      ),
    );
  }
  if (isPlayHelperMeshKind(meshKind)) {
    return finishPlayWorldMesh(createPlayHelperMesh(scene, slotId, name, meshKind, binding, targets, illuminationPart));
  }
  const pooled = poolsPlayPrimitive(binding, slotId) ? createPooledPrimitiveVisual(scene, name, meshKind) : null;
  return finishPlayWorldMesh(pooled ?? createPrimitiveMesh(scene, name, meshKind));
}

/**
 * Whether the primitive visual of `slotId` may draw through the instance pool: the slot binds no deformer (a lattice
 * reads the mesh's own vertices). An explicit sorting layer or order sorts it in a group of its own (`sortPooledLeaf`).
 */
function poolsPlayPrimitive(binding: SnapshotSceneBinding | undefined, slotId: number): boolean {
  return !binding?.deformers.get(slotId);
}

/**
 * Whether a Play world `SpriteComponent` draws through `WorldSpriteBatcher`: enabled on `scene`, not in a Scene Layer
 * (Scene Layers use `OverlayDrawBatcher`), not casting shadows (the shadow depth pass would draw a batch's raw unit
 * quad; a mesh casts unless told not to), and no custom Material override, deformer, or active outline.
 */
function batchesPlaySprite(
  scene: Scene,
  binding: SnapshotSceneBinding | undefined,
  slotId: number,
  componentId: string | undefined,
): boolean {
  if (!sceneWorldSpriteBatching(scene) || !binding) return false;
  if (binding.isOverlaySlot?.(slotId) === true) return false;
  const parts = binding.meshParts.get(slotId);
  const part = (componentId ? parts?.find((entry) => entry.componentId === componentId) : undefined) ?? parts?.[0];
  if ((part ? part.castShadows : binding.meshSorting.get(slotId)?.castShadows) !== false) return false;
  if (binding.deformers.get(slotId)) return false;
  if (binding.outlines.get(slotId)?.bindings.length) return false;
  if (binding.materialAssetGuids.get(slotId)) return false;
  if (componentId && binding.componentMaterialGuids.get(`${slotId}|${componentId}`)) return false;
  return true;
}

function finishPlayWorldMesh(mesh: Mesh): Mesh {
  applyWorldVisualGroup(mesh, { components: [] });
  // In a Scene Layer, an Opaque or Masked Material draws it with depth writes, as in the world (`layer-depth-visuals.ts`).
  markLayerDepthVisual(mesh);
  return mesh;
}
