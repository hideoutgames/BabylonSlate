import { describe, expect, it } from "vitest";
import { componentSurface, EDITOR_VISUAL_COMPONENT_CLASS_IDS, ENGINE_COMPONENT_CLASS_IDS, isLayerOnlyMeshKind } from "./engine-components";

// Hand-written: what each engine component draws decides a Class thumbnail's 2D or 3D view and which actors a
// capture frames. Every descriptor must state it (the descriptor type requires `surface`); this table pins the answer.
const FLAT = [
  "SpriteComponent", "TilemapComponent", "2DPainterComponent", "2DTextureComponent", "2DMaterialComponent",
  "2DPanelComponent", "2DBackgroundBlurComponent", "2DButtonComponent", "2DTextComponent", "2DRichTextComponent", "2DJoystickComponent",
  "2DSliderComponent", "2DRangeSliderComponent", "2DCheckboxComponent", "2DRadioButtonComponent", "2DToggleComponent",
  "2DTextInputComponent", "2DNumericInputComponent", "2DDropdownComponent", "2DProgressBarComponent",
];
const GEOMETRY = [
  "MeshComponent", "DynamicRuntimeMeshComponent", "Text3DComponent", "LandscapeComponent", "FoliageComponent",
  "CableComponent", "SplineComponent", "MirrorComponent", "PortalComponent", "SkyboxComponent", "GlobalWaterVolumeComponent",
  "WaterOceanComponent", "WaterLakeComponent", "WaterRiverComponent", "WaterPuddleComponent",
];

describe("componentSurface", () => {
  it.each(FLAT)("%s draws a 2D surface", (classId) => {
    expect(componentSurface(classId)).toBe("2d");
  });

  it.each(GEOMETRY)("%s draws 3D geometry", (classId) => {
    expect(componentSurface(classId)).toBe("3d");
  });

  it("draws nothing for helpers, lights, physics, audio, layout, decals, particles, Layer Components and unknown classes", () => {
    for (const classId of [
      "ColliderComponent", "RigidBodyComponent", "AudioComponent", "MovementComponent", "CameraComponent",
      "LightComponent", "Light2DComponent", "ParticleComponent", "WaterRemovalVolumeComponent", "FogVolumeComponent",
      "2DVerticalBoxComponent", "2DMaskPanelComponent", "2DFocusTargetComponent", "2DGridPanelComponent",
      "BehaviourTreeComponent", "DecalComponent", "2DPostProcessingPanelComponent", "LayerComponent", "MyScriptComponent",
    ]) {
      expect(componentSurface(classId), classId).toBeNull();
    }
  });

  it("classifies only engine components, every drawn one listed above", () => {
    const drawn = ENGINE_COMPONENT_CLASS_IDS.filter((classId) => componentSurface(classId) !== null);
    expect([...drawn].sort()).toEqual([...FLAT, ...GEOMETRY].sort());
  });
});

describe("editor visuals", () => {
  // Hand-written: every other engine component has a mesh or a helper in the editor's viewports.
  const WITHOUT = [
    "SaveGameComponent",
    "SceneStreamingComponent",
    "AreaRectLightComponent",
    "OutlineComponent",
    "DeformerComponent",
    "WaterBuoyancyComponent",
    "RigidBodyComponent",
    "MovementComponent",
    "PhysicsConstraintComponent",
    "RagdollComponent",
    "AnimationGraphComponent",
    "BehaviourTreeComponent",
    "CodeComponent",
    "NavAgentComponent",
    "2DFocusTargetComponent",
  ];

  it("draws every engine component but those without a place or a look of their own", () => {
    expect(EDITOR_VISUAL_COMPONENT_CLASS_IDS).toEqual(ENGINE_COMPONENT_CLASS_IDS.filter((classId) => !WITHOUT.includes(classId)));
    expect(ENGINE_COMPONENT_CLASS_IDS.filter((classId) => WITHOUT.includes(classId))).toEqual(WITHOUT);
  });
});

describe("isLayerOnlyMeshKind", () => {
  // Hand-written: Play holds an Assign Mesh of these kinds for its Scene Layer. Wrongly in the list, a world visual never shows.
  it.each([
    "2dcontrol", "2djoystick", "2dtexture", "2dmaterial", "2dbutton", "2dpanel", "2dbackgroundblur", "2dlayout", "2dpostprocesspanel", "2dpainter", "2dtext", "2drichtext",
  ])("%s belongs to Scene Layers alone", (meshKind) => {
    expect(isLayerOnlyMeshKind(meshKind)).toBe(true);
  });

  it.each([
    "box", "sprite", "tilemap", "text3d", "skybox", "layercomponent", "camera", "springarm", "audio", "particle", "rigidbody", "renderTargetCapture", "light", "light:hemispheric",
    "light:point", "collider", "collider:{}", "landscape", "foliage", "dynamicRuntimeMesh", "cable", "mirror", "portal", "water", "waterRemoval", "mesh", "", null, undefined,
  ])("%s may belong to the world", (meshKind) => {
    expect(isLayerOnlyMeshKind(meshKind)).toBe(false);
  });
});
