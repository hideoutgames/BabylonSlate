import { createPooledPrimitiveVisual } from "./pooled-primitive-visual";
/**
 * The editor's Babylon mesh for one visual component, and the primitive meshes editor and Play share. A property read
 * here at build time must also change the component's kind in `scene-visual-fingerprint.ts`, or edits to it never
 * rebuild the mesh. `scene-loader.ts` re-exports the public names.
 */
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateLines } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { createEngineBox, createEngineCylinder, createEngineGround, createEnginePlane, createEngineSphere } from "./engine-primitives";
import type { Scene } from "@babylonjs/core/scene";
import {
  BACKGROUND_BLUR_CLASS_ID, isOverlayLayoutClass, isUIControl2DClass, LIGHT_2D_CLASS_ID, MIRROR_CLASS_ID, PORTAL_CLASS_ID, parseSurfaceShadingMode, normalizeWaterBody, overlayPanelDest,
  OVERLAY_SURFACE_SIZE, parseCableProperties, parseMirrorProperties, parseOverlayLayoutProperties, parseOverlayPanelProperties,
  parseSpringArmProperties, POST_PROCESSING_PANEL_CLASS_ID, PRIMITIVE_MESH_DIMENSIONS, UNITS_PER_METRE, SPRING_ARM_COMPONENT_CLASS_ID, supportsOverlayVisualStyle, waterKindForClass,
  type SerializedActor, type SerializedComponent,
  overlayButtonCurrentMaterial,
  isDefaultSpriteLook,
  parseSpriteLook,
  parseSkyboxProperties,
} from "@haptic/core";
import type { TilemapPayload } from "@haptic/assets";
import { parseColliderProperties } from "@haptic/physics";
import { createCableMesh } from "./cable-mesh";
import { createColliderVisualMesh } from "./collider-visual";
import { createDynamicRuntimeMesh } from "./dynamic-runtime-mesh";
import { applyEditorBillboardFromActor, applyEditorBillboardPass, createEditorBillboard, light2DBillboardIcon, lightBillboardIcon } from "./editor-billboard";
import { createEditorCameraModel } from "./editor-camera-model";
import {
  BLOCKING_VOLUME_COLOR,
  createEditorVolumeMesh,
  createTimelineProxyShapeMesh,
  NAV_BLOCKER_VOLUME_COLOR,
  TIMELINE_PROXY_SHAPE_CLASS_ID,
  timelineProxyShapeOptions,
  type EditorVolumeKind,
} from "./editor-volume";
import { createFogVolumeGuide, createReflectionProbeGuide } from "./fog-volume-guide";
import { createDecalGuide } from "./decal-guide";
import { createFoliageMesh } from "./foliage-mesh";
import { GIZMO_AXIS_COLORS } from "./gizmo-host";
import { createModelActorRoot } from "./glb-anim";
import { setUnlitMaterial, type UnlitMaterialKey } from "./unlit-material";
import { createJoystick2DMesh } from "./joystick2d-mesh";
import { createLandscapeMesh } from "./landscape-mesh";
import { applyAlbedoTexture, applyTilemapAlbedoTextures, spritePayloadFor, spritePixelsPerUnit, type MeshAssetContext } from "./mesh-assets";
import { attachMeshCollisionDashes } from "./mesh-collision-dashes";
import { createMirrorSurfaceMesh } from "./mirrors";
import { authoredPortalSurface, createPortalSurfaceMesh } from "./portals";
import { applySpriteLook } from "./sprite-look";
import { createOverlayPanelMesh } from "./overlay-panel-mesh";
import { applyUserInterfaceFallback, createOverlayTextureQuad } from "./overlay-texture-quad";
import { acceptsUserInterfaceMaterial } from "./user-interface-material";
import { markEmptySurface } from "./overlay-empty-surface";
import { applyOverlayVisualStyle } from "./overlay-visual-style";
import { backgroundBlurSettingsOf, createBackgroundBlurMesh } from "./overlay-background-blur";
import { createPainter2DMesh } from "./painter2d-mesh";
import { parentStreamingComponentOf, stringProp, type SceneActorSource } from "./scene-visual-classify";
import { sceneShadowController } from "./shadow-controller";
import { createSkyboxMeshFor } from "./skybox";
import { applyComponentSorting } from "./sorting";
import { createSplineMesh } from "./spline-mesh";
import { createEditorSpringArmMesh } from "./spring-arm";
import { createSpriteQuad } from "./sprite-quad";
import { createText2DMesh } from "./text2d-mesh";
import { createText3DMesh } from "./text3d-mesh";
import { createEditorLayerComponentMesh } from "./layer-component-editor-mesh";
import { createTilemapMeshes, patchTilemapMeshes, worldTileSize } from "./tilemap-mesh";
import { createUIControl2DMesh } from "./ui-controls2d-mesh";
import { createWaterMesh } from "./water-mesh";
import { builtInWaterMaterial } from "./water-template";
import { createWaterRemovalMesh } from "./water-removal-mesh";
import { primitiveOccluderShape, registerOccluderShape } from "./view-occlusion";

/** Build a primitive mesh for editor or Play from a MeshComponent kind; a box, sphere, cylinder or plane is an occluder. */
export function createPrimitiveMesh(
  scene: Scene,
  name: string,
  meshKind: string | null | undefined,
): Mesh {
  const mesh = buildPrimitiveMesh(scene, name, meshKind);
  const { minimum, maximum } = mesh.getBoundingInfo().boundingBox;
  registerOccluderShape(mesh, primitiveOccluderShape(meshKind, minimum.asArray(), maximum.asArray()));
  return mesh;
}

function buildPrimitiveMesh(scene: Scene, name: string, meshKind: string | null | undefined): Mesh {
  switch (meshKind) {
    case "sphere":
      return createEngineSphere(name, { diameter: PRIMITIVE_MESH_DIMENSIONS.size }, scene);
    case "cylinder":
      return createEngineCylinder(name, { height: PRIMITIVE_MESH_DIMENSIONS.size, diameter: PRIMITIVE_MESH_DIMENSIONS.cylinderDiameter }, scene);
    case "plane":
    case "quad":
      return createEnginePlane(name, { size: PRIMITIVE_MESH_DIMENSIONS.size }, scene);
    case "ground":
      return createEngineGround(name, { width: PRIMITIVE_MESH_DIMENSIONS.groundSize, height: PRIMITIVE_MESH_DIMENSIONS.groundSize }, scene);
    case "box":
      return createEngineBox(name, { size: PRIMITIVE_MESH_DIMENSIONS.size }, scene);
    case "sprite":
      return createSpriteQuad(scene, name, { pivot: { x: 0.5, y: 0.5 } });
    case "tilemap":
      return CreatePlane(name, { size: 1 }, scene);
    case "pivot":
      return createPivotMarkerMesh(scene, name);
    default:
      return createEngineBox(name, { size: PRIMITIVE_MESH_DIMENSIONS.size }, scene);
  }
}

const PIVOT_AXIS_LENGTH = 0.55 * UNITS_PER_METRE;
const PIVOT_MATERIAL: UnlitMaterialKey = { textured: false, backFaceCulling: true, fog: false, role: "helper" };

function createPivotMarkerMesh(scene: Scene, name: string): Mesh {
  const root = CreateSphere(name, { diameter: 0.14 * UNITS_PER_METRE }, scene);
  root.isPickable = true;
  // A pale marker, front faces only; editor helpers draw without fog.
  setUnlitMaterial(root, PIVOT_MATERIAL, {
    texture: null, color: [0.92, 0.93, 0.96], alpha: 1, cutoff: 0, blend: false, textureAlpha: false, twoSided: false,
  });
  const axes: Array<{
    suffix: string;
    end: Vector3;
    color: Color3;
  }> = [
    { suffix: "axis-x", end: new Vector3(PIVOT_AXIS_LENGTH, 0, 0), color: GIZMO_AXIS_COLORS.x },
    { suffix: "axis-y", end: new Vector3(0, PIVOT_AXIS_LENGTH, 0), color: GIZMO_AXIS_COLORS.y },
    { suffix: "axis-z", end: new Vector3(0, 0, PIVOT_AXIS_LENGTH), color: GIZMO_AXIS_COLORS.z },
  ];
  for (const axis of axes) {
    const line = CreateLines(
      `${name}:${axis.suffix}`,
      { points: [Vector3.Zero(), axis.end] },
      scene,
    );
    line.color = axis.color;
    line.parent = root;
    line.isPickable = false;
  }
  return root;
}

function colliderWorldKindFromShape(value: unknown): "3d" | "2d" | null {
  if (!value || typeof value !== "object") return null;
  const kind = (value as { kind?: unknown }).kind;
  if (
    kind === "box2d" ||
    kind === "circle" ||
    kind === "capsule2d" ||
    kind === "polygon" ||
    kind === "chain" ||
    kind === "sprite"
  ) {
    return "2d";
  }
  if (
    kind === "box" ||
    kind === "sphere" ||
    kind === "capsule" ||
    kind === "cylinder" ||
    kind === "convex" ||
    kind === "mesh"
  ) {
    return "3d";
  }
  return null;
}

export function createSpriteComponentMesh(
  scene: Scene,
  name: string,
  component: SerializedComponent,
  assets?: MeshAssetContext,
): Mesh {
  const spriteGuid = stringProp(component.properties.assetGuid);
  const payload = spritePayloadFor(assets, spriteGuid);
  const mesh = payload
    ? createSpriteQuad(scene, name, payload, spritePixelsPerUnit(payload.pixelsPerUnit, assets))
    : createPrimitiveMesh(scene, name, "sprite");
  applyAlbedoTexture(mesh, scene, payload?.textureGuid, assets, { shadingMode: parseSurfaceShadingMode(component.properties.shadingMode) });
  applyAuthoredComponentSorting(mesh, component, assets?.sortingLayers);
  const look = parseSpriteLook(component.properties);
  if (!isDefaultSpriteLook(look)) applySpriteLook(mesh, look);
  return mesh;
}

export function createTilemapComponentMesh(
  scene: Scene,
  name: string,
  component: SerializedComponent,
  assets?: MeshAssetContext,
): Mesh {
  const mapGuid = stringProp(component.properties.assetGuid);
  const tilemap = mapGuid ? assets?.tilemaps?.get(mapGuid) : undefined;
  const tilesets = assets?.tilesets ?? new Map();
  if (tilemap && tilesets.size > 0) {
    const size = worldTileSize(tilemap, spritePixelsPerUnit(undefined, assets));
    const mesh = createTilemapMeshes(
      scene,
      name,
      tilemap,
      tilesets,
      size.width,
      size.height,
    );
    applyTilemapAlbedoTextures(mesh, scene, assets, undefined, parseSurfaceShadingMode(component.properties.shadingMode));
    applyAuthoredComponentSorting(mesh, component, assets?.sortingLayers);
    // Live edits of this Tilemap find their chunk meshes by it (`patchTilemapComponentMesh`).
    mesh.metadata = { ...(mesh.metadata ?? {}), tilemapAssetGuid: mapGuid };
    return mesh;
  }
  return createPrimitiveMesh(scene, name, "tilemap");
}

/**
 * Patch a Tilemap component mesh built from `previous` to show `next`: only
 * the chunks whose cells changed are rebuilt, bound to their atlas and sorted
 * as the component sorts. Returns false, changing nothing, when `next` needs
 * the whole mesh rebuilt (`patchTilemapMeshes`).
 */
export function patchTilemapComponentMesh(
  mesh: Mesh,
  component: SerializedComponent,
  previous: TilemapPayload,
  next: TilemapPayload,
  assets: MeshAssetContext,
): boolean {
  const tilesets = assets.tilesets;
  if (!tilesets || tilesets.size === 0 || mesh.metadata?.tilemapAssetGuid !== stringProp(component.properties.assetGuid)) return false;
  const size = worldTileSize(next, spritePixelsPerUnit(undefined, assets));
  const made = patchTilemapMeshes(mesh.getScene(), mesh, previous, next, tilesets, size.width, size.height);
  if (!made) return false;
  if (made.length > 0) {
    applyTilemapAlbedoTextures(mesh, mesh.getScene(), assets, made, parseSurfaceShadingMode(component.properties.shadingMode));
    applyAuthoredComponentSorting(mesh, component, assets.sortingLayers);
  }
  return true;
}

/** Build a Babylon mesh for one visual component. */
export function createMeshForComponent(
  scene: Scene,
  name: string,
  actor: SerializedActor,
  component: SerializedComponent,
  assets?: MeshAssetContext,
  allActors?: SceneActorSource,
): Mesh {
  const mesh = createComponentMesh(scene, name, actor, component, assets, allActors);
  if (supportsOverlayVisualStyle(component.classId)) applyOverlayVisualStyle(mesh, component.properties);
  return mesh;
}

/** Editor planes of layout boxes: invisible, and exactly the box's laid-out rectangle. */
const layoutBoxPlanes = new WeakSet<object>();

/** Whether `mesh` is a layout box's plane, whose rectangle is the box's whatever it holds. A 2D Mask has no size of its own. */
export function isLayoutBoxPlane(mesh: object): boolean {
  return layoutBoxPlanes.has(mesh);
}

function createComponentMesh(
  scene: Scene,
  name: string,
  actor: SerializedActor,
  component: SerializedComponent,
  assets?: MeshAssetContext,
  allActors?: SceneActorSource,
): Mesh {
  if (isOverlayLayoutClass(component.classId)) {
    const props = parseOverlayLayoutProperties(component.properties, component.classId);
    const mesh = CreatePlane(name, { width: Number(component.properties.layoutResolvedWidth ?? props.width) || 0.001, height: Number(component.properties.layoutResolvedHeight ?? props.height) || 0.001 }, scene);
    mesh.visibility = 0;
    if (component.classId !== "2DMaskComponent") layoutBoxPlanes.add(mesh);
    return mesh;
  }
  if (component.classId === POST_PROCESSING_PANEL_CLASS_ID) {
    // The panel's rectangle: the actor's centred `OVERLAY_SURFACE_SIZE` square, sized by its scale. It draws nothing in
    // the editor; its Material runs only in Play.
    const mesh = createEnginePlane(name, { size: OVERLAY_SURFACE_SIZE }, scene);
    mesh.visibility = 0;
    return mesh;
  }
  if (component.classId === "CableComponent") {
    const properties = parseCableProperties(component.properties);
    const mesh = createCableMesh(scene, name, properties);
    if (properties.materialGuid) mesh.material = assets?.resolveMaterial?.(properties.materialGuid, { scene }) ?? null;
    sceneShadowController(scene).setParticipation(mesh, component.properties);
    return mesh;
  }
  if (component.classId === "DynamicRuntimeMeshComponent") return createDynamicRuntimeMesh(scene, name);
  if (component.classId === MIRROR_CLASS_ID) return createMirrorSurfaceMesh(scene, name, parseMirrorProperties(component.properties));
  if (component.classId === PORTAL_CLASS_ID) return createPortalSurfaceMesh(scene, name, authoredPortalSurface(actor.id, component));
  if (component.classId === "SplineComponent") return createSplineMesh(scene, name, component.properties);
  if (component.classId === "SceneStreamingComponent") return createEditorBillboard(scene, name, "default");
  const waterKind = waterKindForClass(component.classId);
  if (waterKind) {
    const body = normalizeWaterBody(component.properties, waterKind);
    const definition = body.assetGuid ? assets?.waters?.get(body.assetGuid) : undefined;
    const material = definition?.materialGuid ? assets?.resolveMaterial?.(definition.materialGuid, { scene }) : null;
    return createWaterMesh(scene, name, body, definition, material ?? builtInWaterMaterial(scene));
  }
  if (component.classId === "WaterRemovalVolumeComponent") return createWaterRemovalMesh(scene, name, component.properties, { editor: true });
  if (component.classId === "FogVolumeComponent") return createFogVolumeGuide(scene, name, component.properties);
  if (component.classId === "DecalComponent") return createDecalGuide(scene, name, component.properties);
  if (component.classId === "ReflectionProbeComponent") return createReflectionProbeGuide(scene, name, component.properties);
  if (component.classId === "LandscapeComponent") return createLandscapeMesh(scene, name, component.properties, assets);
  if (component.classId === "FoliageComponent") return createFoliageMesh(scene, name, component.properties, assets);
  if (component.classId === "SpriteComponent") {
    return createSpriteComponentMesh(scene, name, component, assets);
  }
  if (component.classId === "TilemapComponent") {
    return createTilemapComponentMesh(scene, name, component, assets);
  }
  if (component.classId === "HemisphericFillLightComponent") {
    const mesh = createEditorBillboard(scene, name, "directional_light");
    applyEditorBillboardFromActor(mesh, actor);
    return mesh;
  }
  if (component.classId === "LightComponent") {
    const mesh = createEditorBillboard(
      scene,
      name,
      lightBillboardIcon(component.properties.lightKind),
    );
    applyEditorBillboardFromActor(mesh, actor);
    return mesh;
  }
  if (component.classId === LIGHT_2D_CLASS_ID) {
    const mesh = createEditorBillboard(scene, name, light2DBillboardIcon(component.properties.lightKind));
    applyEditorBillboardFromActor(mesh, actor);
    return mesh;
  }
  if (component.classId === "CameraComponent" || component.classId === "RenderTargetCaptureComponent") {
    return createEditorCameraModel(scene, name);
  }
  if (component.classId === SPRING_ARM_COMPONENT_CLASS_ID) {
    return createEditorSpringArmMesh(
      scene,
      name,
      parseSpringArmProperties(component.properties).armLength,
    );
  }
  if (component.classId === "AudioComponent") {
    return createEditorBillboard(scene, name, "audio");
  }
  if (component.classId === "SkyboxComponent") {
    return createSkyboxMeshFor(scene, name, parseSkyboxProperties(component.properties), assets);
  }
  if (component.classId === "LayerComponent") return createEditorLayerComponentMesh(scene, name, component.properties, assets);
  if (component.classId === "Text3DComponent") {
    const mesh = createText3DMesh(scene, name, component.properties, assets);
    if (component.properties.editorOnly === true && (actor.components.some((entry) => entry.classId === "SceneStreamingComponent") || parentStreamingComponentOf(actor, allActors))) {
      mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
      applyEditorBillboardPass(mesh);
    }
    return mesh;
  }
  if (
    component.classId === "2DTextComponent" ||
    component.classId === "2DRichTextComponent"
  ) {
    return createText2DMesh(scene, name, { ...component.properties, appearProgress: 1 }, assets, {
      rich: component.classId === "2DRichTextComponent",
      bitmapLimits: { retainedBytes: assets?.retainedTextBitmapBytes },
    });
  }
  if (component.classId === "2DTextureComponent") {
    return createOverlayTextureQuad(
      scene,
      name,
      stringProp(component.properties.textureGuid),
      assets,
    );
  }
  if (component.classId === "2DMaterialComponent") {
    const mesh = createEnginePlane(name, { size: OVERLAY_SURFACE_SIZE }, scene);
    applyUserInterfaceFallback(mesh);
    // Without a User Interface Material it draws nothing.
    markEmptySurface(mesh);
    const guid = stringProp(component.properties.materialGuid);
    if (guid && assets?.resolveMaterial) {
      const compiled = assets.resolveMaterial(guid, { scene, unlit: true });
      if (acceptsUserInterfaceMaterial(compiled)) mesh.material = compiled;
    }
    return mesh;
  }
  if (component.classId === "2DPanelComponent") {
    const dest = overlayPanelDest(
      component.properties,
      actor.transform.scale[0],
      actor.transform.scale[1],
    );
    return createOverlayPanelMesh(
      scene,
      name,
      {
        ...parseOverlayPanelProperties(component.properties),
        destWidth: dest.destWidth,
        destHeight: dest.destHeight,
      },
      assets,
    );
  }
  if (component.classId === BACKGROUND_BLUR_CLASS_ID) {
    return createBackgroundBlurMesh(scene, name, backgroundBlurSettingsOf(component.properties));
  }
  if (component.classId === "2DButtonComponent") {
    // Its surface is its hit area, drawn with its Normal Material (Disabled while Is Enabled is off) when it names one.
    const mesh = createEnginePlane(name, { size: OVERLAY_SURFACE_SIZE }, scene);
    applyUserInterfaceFallback(mesh);
    markEmptySurface(mesh);
    const guid = overlayButtonCurrentMaterial(component.properties);
    if (guid && assets?.resolveMaterial) {
      const compiled = assets.resolveMaterial(guid, { scene, unlit: true });
      if (acceptsUserInterfaceMaterial(compiled)) mesh.material = compiled;
    }
    return mesh;
  }
  if (isUIControl2DClass(component.classId)) return createUIControl2DMesh(scene, name, component, assets, component.id);
  if (component.classId === "2DJoystickComponent") return createJoystick2DMesh(scene, name, component.properties, assets);
  if (component.classId === "2DPainterComponent") return createPainter2DMesh(scene, name, component.properties);
  if (component.classId === "ParticleComponent") {
    return createEditorBillboard(scene, name, "particle");
  }
  if (component.classId === "NavMeshComponent") {
    return createEditorBillboard(scene, name, "navmesh");
  }
  if (component.classId === "NavMeshBlockerComponent") {
    const kind: EditorVolumeKind =
      component.properties.kind === "cylinder" ? "cylinder" : "box";
    return createEditorVolumeMesh(scene, name, kind, NAV_BLOCKER_VOLUME_COLOR);
  }
  if (component.classId === "BlockingVolumeComponent") {
    return createEditorVolumeMesh(scene, name, "box", BLOCKING_VOLUME_COLOR);
  }
  if (component.classId === TIMELINE_PROXY_SHAPE_CLASS_ID) {
    return createTimelineProxyShapeMesh(scene, name, timelineProxyShapeOptions(component.properties));
  }
  if (component.classId === "ColliderComponent") {
    const world =
      colliderWorldKindFromShape(component.properties.shape) ?? "3d";
    return createColliderVisualMesh(
      scene,
      name,
      // Draw draft or legacy sizes rather than failing the whole scene load;
      // Details still shows the collider so it can be corrected.
      parseColliderProperties(component.properties, world, { validation: "authoring" }).shape,
    );
  }
  const assetGuid = stringProp(component.properties.assetGuid);
  const visual = assetGuid
    ? createModelActorRoot(scene, name)
    : primitiveVisual(scene, name, typeof component.properties.meshKind === "string" ? component.properties.meshKind : null);
  attachMeshCollisionDashes(visual, component, assets);
  return visual;
}

/** A mesh component's primitive: drawn through the instance pool where the Scene pools (`createPooledPrimitiveVisual`). */
function primitiveVisual(scene: Scene, name: string, kind: string | null): Mesh {
  return createPooledPrimitiveVisual(scene, name, kind) ?? createPrimitiveMesh(scene, name, kind);
}

export function applyAuthoredComponentSorting(mesh: Mesh, component: SerializedComponent, layers?: readonly string[]): void {
  const { sortingLayer, orderInLayer } = component.properties;
  applyComponentSorting(mesh, layers ?? ["Background", "Default", "Foreground", "UI"],
    typeof sortingLayer === "string" ? sortingLayer : "Default",
    typeof orderInLayer === "number" ? orderInLayer : 0);
}
