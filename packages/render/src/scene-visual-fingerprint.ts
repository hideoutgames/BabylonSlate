/**
 * Visual fingerprints: `EditorSceneSync` rebuilds an actor's meshes when its fingerprint changes, so a component's kind
 * must change whenever `createComponentMesh` in `scene-component-mesh.ts` would build a different mesh. Both are typed over
 * the components the editor draws (`EditorVisualClassId`), so a new one missing from either fails the type check.
 * `scene-loader.ts` re-exports the public names.
 */
import {
  BACKGROUND_BLUR_CLASS_ID,
  parseBackgroundBlurProperties,
  isOverlayLayoutClass, isUIControl2DClass, LIGHT_2D_CLASS_ID, MIRROR_CLASS_ID, PORTAL_CLASS_ID, parsePortalProperties, parseSurfaceShadingMode, overlayPanelDest, parseCableProperties,
  isDefaultSpriteLook, parseSpriteLook,
  POST_PROCESSING_PANEL_CLASS_ID,
  parseFogVolumeProperties, parseDecalProperties, parseMirrorProperties, parseOverlayLayoutProperties, parseOverlayPanelProperties,
  parseReflectionProbeProperties, parseSkyboxProperties, parseSpringArmProperties, parseText2DProperties,
  parseText3DProperties,
  parseLayerComponentProperties, SKYBOX_FACE_KEYS, SPRING_ARM_COMPONENT_CLASS_ID, isWaterBodyClass, type SerializedActor,
  type SerializedComponent,
} from "@haptic/core";
import { meshCollisionFingerprint } from "@haptic/assets";
import { editorBillboardKind, light2DBillboardIcon, lightBillboardIcon } from "./editor-billboard";
import { timelineProxyShapeOptions } from "./editor-volume";
import { EDITOR_CAMERA_MODEL_KIND } from "./editor-camera-model";
import { foliagePropertiesFingerprint, foliageSourceFingerprint } from "./foliage-mesh";
import type { MeshAssetContext } from "./mesh-assets";
import { overlayPanelVisualKind } from "./overlay-panel-mesh";
import { overlayTextureVisualKind } from "./overlay-texture-quad";
import {
  componentTurnedOff, drawnOverlayButtons, editorButtonMaterial, helperBillboardIconOf, needsOriginRoot, parentVisualComponentId, stringProp, visualComponentsOf, type EditorVisualClassId, type SceneActorSource,
} from "./scene-visual-classify";

function withoutRenderTransform(properties: Record<string, unknown>): Record<string, unknown> {
  if (!("renderTransform" in properties)) return properties;
  const rest = { ...properties };
  delete rest.renderTransform;
  return rest;
}

function componentVisualKind(
  component: SerializedComponent,
  assets?: MeshAssetContext,
  actor?: SerializedActor,
  allActors?: SceneActorSource,
): string {
  const classId = component.classId as EditorVisualClassId;
  // Only what has a disabled look is built another way while a 2D Button turns it off.
  const turnedOff = () => !!actor && componentTurnedOff(actor, component, allActors);
  if (isOverlayLayoutClass(classId)) {
    const props = parseOverlayLayoutProperties(component.properties, component.classId);
    return `layout:${component.classId}:${component.properties.layoutResolvedWidth ?? props.width}:${component.properties.layoutResolvedHeight ?? props.height}`;
  }
  if (classId === POST_PROCESSING_PANEL_CLASS_ID) return "postProcessingPanel";
  if (classId === "SceneStreamingComponent") return editorBillboardKind("default");
  const asset = stringProp(component.properties.assetGuid) ?? "";
  if (classId === "CableComponent") {
    // Only topology, Enabled (which the frozen active-mesh queue must see) and
    // Material rebuild the tube; other edits apply live in syncEditorCablePreviews.
    // Construction assigns the Material, and editor material binding restores a
    // mesh's construction material when the guid is cleared, so a Material
    // change needs a fresh mesh. The rebuilt mesh keeps its editor simulation.
    const cable = parseCableProperties(component.properties);
    return `cable:${cable.enabled}:${cable.numSegments}:${cable.numSides}:${cable.tileMaterial}:${JSON.stringify(cable.materialGuid)}`;
  }
  if (classId === "DynamicRuntimeMeshComponent") return "dynamicRuntimeMesh";
  // Every property but the Material rebuilds the surface; editor material binding applies the override.
  if (classId === MIRROR_CLASS_ID) return `mirror:${JSON.stringify({ ...parseMirrorProperties(component.properties), materialGuid: null })}`;
  if (classId === PORTAL_CLASS_ID) return `portal:${JSON.stringify({ ...parsePortalProperties(component.properties), materialGuid: null })}`;
  if (classId === "SplineComponent") return `spline:${JSON.stringify(component.properties)}`;
  if (isWaterBodyClass(classId)) return `water:${component.classId}:${JSON.stringify(component.properties)}`;
  if (classId === "WaterRemovalVolumeComponent") return `waterRemoval:${JSON.stringify(component.properties)}`;
  if (classId === "FogVolumeComponent") {
    const volume = parseFogVolumeProperties(component.properties);
    return `fogVolume:${volume.shape}:${volume.size.join(",")}`;
  }
  if (classId === "DecalComponent") {
    const decal = parseDecalProperties(component.properties);
    return `decal:${decal.size.join(",")}`;
  }
  if (classId === "ReflectionProbeComponent") return `reflectionProbe:${parseReflectionProbeProperties(component.properties).size.join(",")}`;
  if (classId === "LandscapeComponent") return `landscape:${component.properties.subdivisions}`;
  if (classId === "FoliageComponent") return `foliage:${foliagePropertiesFingerprint(component.properties)}:${foliageSourceFingerprint(component.properties, assets)}`;
  if (classId === "MeshComponent") {
    const kind =
      typeof component.properties.meshKind === "string"
        ? component.properties.meshKind
        : "box";
    const collision = meshCollisionFingerprint(
      component.properties,
      asset ? assets?.modelPayloads?.get(asset) : undefined,
    );
    return `mesh:${kind}:${asset}:${collision}`;
  }
  if (classId === "SpriteComponent") return `sprite:${asset}:${parseSurfaceShadingMode(component.properties.shadingMode)}${spriteLookKey(component.properties)}`;
  if (classId === "TilemapComponent") return `tilemap:${asset}:${parseSurfaceShadingMode(component.properties.shadingMode)}`;
  if (classId === "HemisphericFillLightComponent") {
    return editorBillboardKind("directional_light");
  }
  if (classId === LIGHT_2D_CLASS_ID) return editorBillboardKind(light2DBillboardIcon(component.properties.lightKind));
  if (classId === "LightComponent") {
    return editorBillboardKind(lightBillboardIcon(component.properties.lightKind));
  }
  if (classId === "CameraComponent" || classId === "RenderTargetCaptureComponent") return EDITOR_CAMERA_MODEL_KIND;
  if (classId === SPRING_ARM_COMPONENT_CLASS_ID) {
    return `springarm:${parseSpringArmProperties(component.properties).armLength}`;
  }
  if (classId === "AudioComponent") return editorBillboardKind("audio");
  if (classId === "SkyboxComponent") {
    const { sky, atmosphere, size, faces } = parseSkyboxProperties(component.properties);
    return sky === "atmosphere"
      ? `skybox:atmosphere:${atmosphere.haze}:${atmosphere.clouds}:${atmosphere.groundColor.join(",")}`
      : `skybox:${size}:${SKYBOX_FACE_KEYS.map((key) => faces[key] ?? "").join(",")}`;
  }
  // Draw Size, Pivot and Space shape the quad; its source's preview texture is the same object for one source and size.
  if (classId === "LayerComponent") {
    const parsed = parseLayerComponentProperties(component.properties);
    return `layercomponent:${parsed.layerActorClassId ?? ""}:${parsed.layerAssetGuid ?? ""}:${parsed.space}:${parsed.drawSize.join("x")}:${parsed.pivot.join(",")}:${parsed.pixelsPerUnit}:${parsed.twoSided}`;
  }
  if (classId === "Text3DComponent") {
    const parsed = parseText3DProperties(component.properties);
    return `text3d:${parsed.text}:${parsed.size}:${parsed.color.join(",")}:${parsed.fontAssetGuid ?? ""}:${parsed.alignment}`;
  }
  if (
    classId === "2DTextComponent" ||
    classId === "2DRichTextComponent"
  ) {
    const parsed = parseText2DProperties(component.properties, {
      rich: classId === "2DRichTextComponent",
    });
    return `2dtext:${component.classId}:${parsed.text}:${parsed.size}:${parsed.pixelScale}:${parsed.renderer}:${parsed.fontAssetGuid ?? ""}:${parsed.color.join(",")}:${parsed.alignment}:${parsed.verticalAlignment}:${parsed.bold}:${parsed.italic}:${parsed.underline}:${parsed.outline}:${parsed.outlineColor.join(",")}:${parsed.wrapWidth}:${parsed.wrapHeight}:${parsed.layoutLineWrap ?? ""}:${parsed.overflowPolicy}:${parsed.hitTest}:${parsed.materialGuid ?? ""}:${parsed.materialUv}`;
  }
  if (classId === "2DTextureComponent") {
    return overlayTextureVisualKind(
      stringProp(component.properties.textureGuid),
      component.properties.hitTest,
      assets?.textureBytes,
      assets?.texturePixelSizes,
    );
  }
  if (classId === "2DMaterialComponent") {
    return `2dmaterial:${stringProp(component.properties.materialGuid) ?? ""}:${String(component.properties.hitTest ?? "ignore")}`;
  }
  if (classId === BACKGROUND_BLUR_CLASS_ID) {
    const { blurStrength, cornerRadius } = parseBackgroundBlurProperties(component.properties);
    return `2dbackgroundblur:${blurStrength}:${cornerRadius}:${String(component.properties.hitTest ?? "ignore")}`;
  }
  // A render transform is a pivot on the built visual (`render-transform.ts`), never a rebuild.
  if (isUIControl2DClass(classId)) {
    return `2dcontrol:${component.classId}:${turnedOff()}:${JSON.stringify(withoutRenderTransform(component.properties))}`;
  }
  if (classId === "2DJoystickComponent" || classId === "2DPainterComponent") {
    const structural = Object.fromEntries(Object.entries(component.properties).filter(([key]) => key !== "opacity" && key !== "tint" && key !== "renderTransform"));
    return `${classId === "2DJoystickComponent" ? "2djoystick" : "2dpainter"}:${JSON.stringify(structural)}`;
  }
  if (classId === "2DPanelComponent") {
    const dest = overlayPanelDest(
      component.properties,
      actor?.transform.scale[0] ?? 1,
      actor?.transform.scale[1] ?? 1,
    );
    return overlayPanelVisualKind(
      {
        ...parseOverlayPanelProperties(component.properties),
        destWidth: dest.destWidth,
        destHeight: dest.destHeight,
      },
    );
  }
  if (classId === "2DButtonComponent") {
    return `2dbutton:${String(component.properties.hitTest ?? "block")}:${editorButtonMaterial(component, turnedOff()) ?? ""}`;
  }
  if (classId === "ParticleComponent") {
    return editorBillboardKind("particle");
  }
  if (classId === "NavMeshComponent") {
    return editorBillboardKind("navmesh");
  }
  if (classId === "NavMeshBlockerComponent") {
    const kind =
      component.properties.kind === "cylinder" ? "cylinder" : "box";
    return `volume:navblocker:${kind}`;
  }
  if (classId === "BlockingVolumeComponent") {
    return "volume:blocking";
  }
  if (classId === "TimelineProxyShapeComponent") {
    const { color, twoD } = timelineProxyShapeOptions(component.properties);
    return `proxyShape:${twoD ? "2d" : "3d"}:${color}`;
  }
  if (classId === "ColliderComponent") {
    return `collider:${JSON.stringify(component.properties.shape ?? {})}`;
  }
  // A component drawn in the editor needs a line above: without one, this fails the type check.
  classId satisfies never;
  return component.classId;
}

/** Fingerprint so EditorSceneSync rebuilds when visual parts change. */

/** A Sprite's Tint and flips in its fingerprint, so a change rebuilds the editor visual; nothing at the defaults. */
function spriteLookKey(properties: Record<string, unknown>): string {
  const look = parseSpriteLook(properties);
  return isDefaultSpriteLook(look) ? "" : `:look:${look.tint.join(",")}:${look.flipX ? 1 : 0}${look.flipY ? 1 : 0}`;
}
export function actorVisualFingerprint(
  actor: SerializedActor,
  assets?: MeshAssetContext,
  allActors?: SceneActorSource,
): string {
  const visuals = visualComponentsOf(actor, allActors);
  const mode = needsOriginRoot(actor, allActors) ? "origin" : "single";
  if (visuals.length === 0) {
    return `${mode}:${editorMeshKindOf(actor, assets, allActors) ?? ""}`;
  }
  // Each visual is built under its parent's, so a component moved under another rebuilds.
  const attached = visuals.some((component) => component.parentId)
    ? { visuals: new Set(visuals.map((component) => component.id)), byId: new Map(actor.components.map((component) => [component.id, component])) }
    : null;
  const parentKey = (component: SerializedComponent) => {
    const parent = attached && parentVisualComponentId(component, attached.visuals, attached.byId);
    return parent ? `<${parent}` : "";
  };
  return `${mode}:${visuals
    .map((component) => `${component.id}${parentKey(component)}:${componentVisualKind(component, assets, actor, allActors)}`)
    .join(";")}`;
}

/** Resolve the editor mesh kind, including billboard helpers for location-only components. */
export function editorMeshKindOf(
  actor: SerializedActor,
  assets?: MeshAssetContext,
  allActors?: SceneActorSource,
): string | null {
  const cable = actor.components.find((component) => component.classId === "CableComponent");
  if (cable) return componentVisualKind(cable);
  const meshComponent = actor.components.find(
    (component) => component.classId === "MeshComponent",
  );
  const spriteComponent = actor.components.find(
    (component) => component.classId === "SpriteComponent",
  );
  const tilemapComponent = actor.components.find(
    (component) => component.classId === "TilemapComponent",
  );
  const asset =
    stringProp(meshComponent?.properties.assetGuid) ||
    stringProp(spriteComponent?.properties.assetGuid) ||
    stringProp(tilemapComponent?.properties.assetGuid) ||
    "";
  if (typeof meshComponent?.properties.meshKind === "string") {
    return `${meshComponent.properties.meshKind}:${asset}`;
  }
  if (spriteComponent) return `sprite:${asset}:${parseSurfaceShadingMode(spriteComponent.properties.shadingMode)}${spriteLookKey(spriteComponent.properties)}`;
  if (tilemapComponent) return `tilemap:${asset}:${parseSurfaceShadingMode(tilemapComponent.properties.shadingMode)}`;
  if (
    actor.components.some(
      (component) => component.classId === "HemisphericFillLightComponent",
    )
  ) {
    return editorBillboardKind("directional_light");
  }
  if (actor.components.some((component) => component.classId === "LightComponent")) {
    const light = actor.components.find(
      (component) => component.classId === "LightComponent",
    );
    return editorBillboardKind(lightBillboardIcon(light?.properties.lightKind));
  }
  if (actor.components.some((component) => component.classId === "AreaRectLightComponent")) return editorBillboardKind("directional_light");
  const light2D = actor.components.find((component) => component.classId === LIGHT_2D_CLASS_ID);
  if (light2D) return editorBillboardKind(light2DBillboardIcon(light2D.properties.lightKind));
  if (actor.components.some((component) => component.classId === "CameraComponent" || component.classId === "RenderTargetCaptureComponent")) {
    return EDITOR_CAMERA_MODEL_KIND;
  }
  if (actor.components.some((component) => component.classId === "AudioComponent")) {
    return editorBillboardKind("audio");
  }
  const skyboxComponent = actor.components.find(
    (component) => component.classId === "SkyboxComponent",
  );
  if (skyboxComponent) return componentVisualKind(skyboxComponent);
  const text3dComponent = actor.components.find(
    (component) => component.classId === "Text3DComponent",
  );
  if (text3dComponent) return componentVisualKind(text3dComponent);
  const text2dComponent = actor.components.find(
    (component) =>
      component.classId === "2DTextComponent" ||
      component.classId === "2DRichTextComponent",
  );
  if (text2dComponent) return componentVisualKind(text2dComponent);
  const texture2dComponent = actor.components.find(
    (component) => component.classId === "2DTextureComponent",
  );
  if (texture2dComponent) return componentVisualKind(texture2dComponent, assets);
  const material2dComponent = actor.components.find(
    (component) => component.classId === "2DMaterialComponent",
  );
  if (material2dComponent) return componentVisualKind(material2dComponent, assets);
  const panel2dComponent = actor.components.find(
    (component) => component.classId === "2DPanelComponent",
  );
  if (panel2dComponent) return componentVisualKind(panel2dComponent, assets, actor);
  const blur2dComponent = actor.components.find((component) => component.classId === BACKGROUND_BLUR_CLASS_ID);
  if (blur2dComponent) return componentVisualKind(blur2dComponent, assets, actor);
  const control2dComponent = actor.components.find(component => isUIControl2DClass(component.classId));
  if (control2dComponent) return componentVisualKind(control2dComponent, assets, actor, allActors);
  const joystick2dComponent = actor.components.find(component => component.classId === "2DJoystickComponent");
  if (joystick2dComponent) return componentVisualKind(joystick2dComponent, assets, actor);
  const painter2dComponent = actor.components.find((component) => component.classId === "2DPainterComponent");
  if (painter2dComponent) return componentVisualKind(painter2dComponent, assets, actor);
  const buttons = drawnOverlayButtons(actor, allActors), button2dComponent = actor.components.find((component) => buttons.has(component.id));
  if (button2dComponent) return componentVisualKind(button2dComponent, assets, actor, allActors);
  if (
    actor.components.some((component) => component.classId === "ParticleComponent")
  ) {
    return editorBillboardKind("particle");
  }
  if (actor.components.some((component) => component.classId === "NavMeshComponent")) {
    return editorBillboardKind("navmesh");
  }
  const helper = helperBillboardIconOf(actor);
  return helper ? editorBillboardKind(helper) : null;
}
