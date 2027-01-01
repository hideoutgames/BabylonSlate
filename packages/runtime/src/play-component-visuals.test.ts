import { describe, expect, it } from "vitest";
import { ENGINE_COMPONENT_CLASS_IDS } from "@haptic/core";
import type { ActorComponent } from "@haptic/object-model";
import { isPlayRenderable, playMeshKindOf } from "./play-component-visuals";

type When = "always" | "never" | "on a Scene Layer" | "off a Scene Layer" | "Render In Game" | "drawn button";

// Hand-written: when Play sends a visual for each engine component, and the mesh kind its Assign Mesh names, with the
// component's properties empty. The renderer builds by these kinds, so a change here is a change of what Play draws.
const PLAYED: ReadonlyArray<readonly [when: When, meshKind: string | null, classIds: readonly string[]]> = [
  ["never", null, ["SaveGameComponent", "SceneStreamingComponent", "SplineComponent", "AreaRectLightComponent", "FogVolumeComponent", "DecalComponent", "ReflectionProbeComponent", "OutlineComponent", "DeformerComponent", "Light2DComponent", "WaterBuoyancyComponent", "MovementComponent", "PhysicsConstraintComponent", "RagdollComponent", "AnimationGraphComponent", "BehaviourTreeComponent", "CodeComponent", "NavAgentComponent", "NavMeshComponent", "NavMeshBlockerComponent", "BlockingVolumeComponent", "2DFocusTargetComponent"]],
  ["always", "landscape", ["LandscapeComponent"]],
  ["always", "foliage", ["FoliageComponent"]],
  ["always", "box", ["MeshComponent"]],
  ["always", "dynamicRuntimeMesh", ["DynamicRuntimeMeshComponent"]],
  ["always", "cable", ["CableComponent"]],
  ["always", "sprite", ["SpriteComponent"]],
  ["always", "tilemap", ["TilemapComponent"]],
  ["always", "camera", ["CameraComponent"]],
  ["never", "renderTargetCapture", ["RenderTargetCaptureComponent"]],
  ["always", "springarm", ["SpringArmComponent"]],
  ["always", "light:point", ["LightComponent"]],
  ["always", "mirror", ["MirrorComponent"]],
  ["always", "portal", ["PortalComponent"]],
  ["always", "light:hemispheric", ["HemisphericFillLightComponent"]],
  ["always", "skybox", ["SkyboxComponent"]],
  ["always", "text3d", ["Text3DComponent"]],
  ["off a Scene Layer", "layercomponent", ["LayerComponent"]],
  ["never", "audio", ["AudioComponent"]],
  ["never", "particle", ["ParticleComponent"]],
  ["always", "water", ["GlobalWaterVolumeComponent", "WaterOceanComponent", "WaterLakeComponent", "WaterRiverComponent", "WaterPuddleComponent"]],
  ["always", "waterRemoval", ["WaterRemovalVolumeComponent"]],
  ["never", "rigidbody", ["RigidBodyComponent"]],
  ["Render In Game", "collider:{}", ["ColliderComponent"]],
  ["always", "2dlayout", ["2DScrollBoxComponent", "2DVerticalBoxComponent", "2DHorizontalBoxComponent", "2DOverlayBoxComponent", "2DNamedSlotComponent", "2DSpacerComponent", "2DVirtualizedListComponent", "2DVirtualizedGridComponent", "2DMaskPanelComponent", "2DMaskComponent", "2DSafeAreaComponent", "2DSizeBoxComponent", "2DScaleBoxComponent", "2DWrapBoxComponent", "2DUniformGridComponent", "2DGridPanelComponent"]],
  ["always", "2dpainter", ["2DPainterComponent"]],
  ["always", "2djoystick", ["2DJoystickComponent"]],
  ["on a Scene Layer", "2dcontrol", ["2DSliderComponent", "2DRangeSliderComponent", "2DCheckboxComponent", "2DRadioButtonComponent", "2DToggleComponent", "2DTextInputComponent", "2DNumericInputComponent", "2DDropdownComponent", "2DProgressBarComponent"]],
  ["drawn button", "2dbutton", ["2DButtonComponent"]],
  ["always", "2dmaterial", ["2DMaterialComponent"]],
  ["always", "2dtexture", ["2DTextureComponent"]],
  ["always", "2dtext", ["2DTextComponent"]],
  ["always", "2drichtext", ["2DRichTextComponent"]],
  ["always", "2dpanel", ["2DPanelComponent"]],
  ["always", "2dbackgroundblur", ["2DBackgroundBlurComponent"]],
  ["on a Scene Layer", "2dpostprocesspanel", ["2DPostProcessingPanelComponent"]],
];

const component = (classId: string, { layer = false, properties = {}, destroyed = false }: { layer?: boolean; properties?: Record<string, unknown>; destroyed?: boolean } = {}) => ({
  classId, guid: "component", destroyed, owner: { sceneLayerId: layer ? "hud" : null }, getVariable: (name: string) => properties[name],
}) as unknown as ActorComponent;

describe("what Play shows of a component", () => {
  it("lists every engine component once", () => {
    expect(PLAYED.flatMap(([, , classIds]) => classIds).sort()).toEqual([...ENGINE_COMPONENT_CLASS_IDS].sort());
  });

  it.each(PLAYED.flatMap(([when, meshKind, classIds]) => classIds.map((classId) => [classId, when, meshKind] as const)))("%s: %s, as %s", (classId, when, meshKind) => {
    const drawn = { drawn: new Set(["component"]) } as unknown as Parameters<typeof isPlayRenderable>[1];
    expect({
      world: isPlayRenderable(component(classId), undefined, "3d"),
      layer: isPlayRenderable(component(classId, { layer: true }), undefined, "3d"),
      renderInGame: isPlayRenderable(component(classId, { properties: { renderInGame: true } }), undefined, "3d"),
      button: isPlayRenderable(component(classId), drawn, "3d"),
      meshKind: playMeshKindOf(component(classId)),
    }).toEqual({
      world: when === "always" || when === "off a Scene Layer",
      layer: when === "always" || when === "on a Scene Layer",
      renderInGame: when === "always" || when === "off a Scene Layer" || when === "Render In Game",
      button: when === "always" || when === "off a Scene Layer" || when === "drawn button",
      meshKind,
    });
  });

  it("shows nothing of a destroyed or editor-only component, and nothing of an unknown class", () => {
    expect(isPlayRenderable(component("MeshComponent", { destroyed: true }), undefined, "3d")).toBe(false);
    expect(isPlayRenderable(component("MeshComponent", { properties: { editorOnly: true } }), undefined, "3d")).toBe(false);
    expect(isPlayRenderable(component("DoorComponent"), undefined, "3d")).toBe(false);
    expect(playMeshKindOf(component("DoorComponent"))).toBeNull();
  });

  it("names a Mesh, a Collider and a Light by their own properties", () => {
    expect(playMeshKindOf(component("MeshComponent", { properties: { meshKind: "sphere" } }))).toBe("sphere");
    expect(playMeshKindOf(component("ColliderComponent", { properties: { shape: { kind: "box" } } }))).toBe('collider:{"kind":"box"}');
    expect(playMeshKindOf(component("LightComponent", { properties: { lightKind: "spot" } }))).toBe("light:spot");
  });
});
