/** What a script stores in a component's ranged number is what the component uses: held to `componentValueRange`. */
import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer } from "@haptic/core";
import { isSceneLayerExclusiveComponent } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";

/** What each of `writes`, set in turn by a script on a component it added, reads as right after. */
async function written(classId: string, writes: ReadonlyArray<readonly [string, unknown]>, commands: CommandMessage[] = []): Promise<unknown[]> {
  const overlay = isSceneLayerExclusiveComponent(classId);
  const actors = [createActor("host", "Host", { classId: "Writer", components: [] })];
  const scene = createDefaultScene(overlay ? "2d" : "3d");
  if (overlay) scene.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, playSceneGuid: "scene", physicsWorld: overlay ? "2d" : "3d", onCommand: (command) => commands.push(command),
    playScene: { ...scene, actors: overlay ? [] : actors },
    ...(overlay ? { sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors } } } : {}),
  });
  await runtime.loadScripts([{
    classId: "Writer", parentClassId: overlay ? "SceneLayerActor" : "Actor", assetGuid: "writer-script", anchors: [],
    source: `export function begin(ctx) {
      const part = ctx.addComponent(ctx.self, ${JSON.stringify(classId)});
      const read = [];
      for (const [name, value] of ${JSON.stringify(writes)}) {
        ctx.$setVariableOn(part, name, value);
        read.push(ctx.$getVariableFrom(part, name));
      }
      ctx.$setVariable("read", read);
    }`,
    entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
  }]);
  await runtime.realizePlayWorld();
  runtime.start();
  try {
    runtime.tick();
    return runtime.getWorld().getActors().find((actor) => actor.classId === "Writer")!.getVariable("read") as unknown[];
  } finally {
    runtime.stop();
  }
}

/** [component, property, given, stored] */
type Case = readonly [string, string, unknown, unknown];

function holds(cases: readonly Case[]): void {
  it.each([...new Set(cases.map(([classId]) => classId))])("%s", async (classId) => {
    const own = cases.filter((entry) => entry[0] === classId);
    const read = await written(classId, own.map(([, name, given]) => [name, given]));
    expect(own.map(([, name, given], index) => [name, given, read[index]])).toEqual(own.map(([, name, given, stored]) => [name, given, stored]));
  });
}

describe("a script's number is held to what the component can use", () => {
  // Havok refuses a negative damping, friction or restitution, and a Ragdoll any number out of range.
  holds([
    ["RigidBodyComponent", "mass", -5, 0.001],
    ["RigidBodyComponent", "linearDamping", -1, 0],
    ["RigidBodyComponent", "angularDamping", -1, 0],
    ["RigidBodyComponent", "gravityScale", -1, -1],
    ["ColliderComponent", "friction", -1, 0],
    ["ColliderComponent", "restitution", -1, 0],
    ["PhysicsConstraintComponent", "distance", -10, 0],
    ["PhysicsConstraintComponent", "maxAngle", 720, 180],
    ["RagdollComponent", "totalMass", 0, 0.001],
    ["RagdollComponent", "radius", 0.05, 0.1],
    ["RagdollComponent", "angularLimit", 270, 180],
    ["RagdollComponent", "restitution", 2, 1],
    ["MovementComponent", "maxSpeed", -100, 0],
    ["MovementComponent", "airControl", 4, 1],
    ["MovementComponent", "maxSlopeAngle", 120, 89.9],
    ["MovementComponent", "radius", 0, 0.1],
  ]);

  // A light, a Fog Volume, a Decal or a text shrunk to nothing used its default size instead: it popped to full size.
  holds([
    ["LightComponent", "range", 0, 1],
    ["LightComponent", "intensity", -2, 0],
    ["LightComponent", "intensity", 50, 50],
    ["LightComponent", "outerAngle", 200, 179],
    ["HemisphericFillLightComponent", "intensity", -1, 0],
    ["Light2DComponent", "radius", 0, 0.01],
    ["Light2DComponent", "outerAngle", 0, 1],
    ["FogVolumeComponent", "size", [0, 500, -3], [0.01, 500, 0.01]],
    ["FogVolumeComponent", "edgeFalloff", 3, 1],
    ["DecalComponent", "size", [0, 0, 0], [0.01, 0.01, 0.01]],
    ["DecalComponent", "opacity", 1.5, 1],
    ["DecalComponent", "sortOrder", 1.6, 2],
    ["ReflectionProbeComponent", "size", [-1, 10, 10], [0.01, 10, 10]],
    ["OutlineComponent", "width", 100, 8],
    ["DeformerComponent", "strength", 2, 1],
    ["SkyboxComponent", "size", 0, 100],
    ["SkyboxComponent", "haze", 40, 10],
    ["Text3DComponent", "size", 0, 1],
    ["LayerComponent", "pixelsPerUnit", 0, 0.01],
    ["LayerComponent", "drawSize", [0, 300.4], [1, 300]],
    ["CameraComponent", "orthographicSize", 0, 10],
    ["CameraComponent", "nearClip", -5, 0.1],
    ["RenderTargetCaptureComponent", "fieldOfView", 0, 1],
    ["SpringArmComponent", "armLength", -50, 0],
    ["CableComponent", "numSegments", 1000, 64],
    ["CableComponent", "numSegments", 7.6, 8],
  ]);

  // Each channel of a colour that takes nothing brighter than white; a Light's own takes any.
  holds([
    ["AreaRectLightComponent", "color", [2, 0.5, -1], [1, 0.5, 0]],
    ["Light2DComponent", "color", [2, 0.5, -1], [1, 0.5, 0]],
    ["MirrorComponent", "tint", [2, 0.5, -1], [1, 0.5, 0]],
    ["2DPainterComponent", "fillColor", [2, 0.5, -1, 3], [1, 0.5, 0, 1]],
    ["LightComponent", "color", [2, 0.5, 0], [2, 0.5, 0]],
  ]);

  holds([
    ["GlobalWaterVolumeComponent", "waveScale", 50, 10],
    ["WaterRiverComponent", "width", 0, 10],
    ["WaterLakeComponent", "flowDirection", 500, 360],
    ["WaterRemovalVolumeComponent", "height", 0, 1],
    ["WaterBuoyancyComponent", "drag", 400, 50],
    ["AudioComponent", "volume", 3, 1],
    ["NavAgentComponent", "radius", 0, 5],
    ["NavMeshBlockerComponent", "cost", 0.5, 1.01],
  ]);

  // A control, a Joystick or a text of size 0 used its default size instead.
  holds([
    ["2DProgressBarComponent", "width", 0, 0.1],
    ["2DSliderComponent", "opacity", 2, 1],
    ["2DTextInputComponent", "fontSize", 0, 0.1],
    ["2DTextInputComponent", "maxLength", -4, 0],
    ["2DTextComponent", "size", 0, 1],
    ["2DTextComponent", "size", 400, 400],
    ["2DTextComponent", "outline", -1, 0],
    ["2DRichTextComponent", "appearInterval", -1, 0],
    ["2DVerticalBoxComponent", "gap", -20, 0],
    ["2DVerticalBoxComponent", "paddingLeft", -20, 0],
    ["2DVerticalBoxComponent", "opacity", -1, 0],
    ["2DVirtualizedListComponent", "overscan", 500, 64],
    ["2DSafeAreaComponent", "insetTop", -5, 0],
    ["2DScaleBoxComponent", "userSpecifiedScale", -1, 0],
    ["2DSizeBoxComponent", "widthOverride", -1, -1],
    ["2DPanelComponent", "marginLeft", 3, 1],
    ["2DPainterComponent", "pixelsPerUnit", 100, 16],
    ["2DJoystickComponent", "radius", 0, 1],
    ["2DBackgroundBlurComponent", "blurStrength", 500, 100],
    ["2DPostProcessingPanelComponent", "opacity", 9, 1],
  ]);

  it("a vector set on a component that has none yet is stored as the component reads it", async () => {
    const size = { x: 40, y: 0, z: 20 };
    expect(await written("DecalComponent", [["size", size]])).toEqual([[40, 0.01, 20]]);
    expect(await written("CableComponent", [["endPosition", { x: 1, y: 2, z: 3 }]])).toEqual([[1, 2, 3]]);
    expect(await written("WaterBuoyancyComponent", [["offset", { x: 1, y: 2, z: 3 }]])).toEqual([[1, 2, 3]]);
  });

  // A list property keeps its value for a text that is none of its options, a list of numbers takes the nearest.
  holds([
    ["LightComponent", "lightKind", "spot", "spot"],
    ["LightComponent", "lightKind", "abc", "spot"],
    ["RigidBodyComponent", "motionType", "", "dynamic"],
    ["MovementComponent", "inputSpace", "Actor", "Actor"],
    ["2DRichTextComponent", "appearTransition", "class:MyCurve", "class:MyCurve"],
    ["2DVirtualizedListComponent", "scrollAxis", "both", "vertical"],
    ["ReflectionProbeComponent", "resolution", 200, 256],
    ["ReflectionProbeComponent", "resolution", 1, 64],
    ["2DTextureComponent", "tint", [3, -1, 1, 2], [3, 0, 1, 1]],
    ["SpriteComponent", "tint", { x: 3, y: 1, z: 1, w: 2 }, [3, 1, 1, 1]],
  ]);

  it("says once per component and property which options a list takes", async () => {
    const commands: CommandMessage[] = [];
    await written("LightComponent", [["lightKind", "abc"], ["lightKind", "xyz"]], commands);
    const said = commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []);
    expect(said).toEqual(["Set Kind got abc, which is not one of its options, so the Light component keeps its value. It takes: point, spot, directional."]);
  });

  it("a value that is no finite number, on any axis, keeps the current one", async () => {
    expect(await written("FogVolumeComponent", [["size", [5, null, 5]], ["density", null]])).toEqual([[1000, 1000, 1000], 0.001]);
  });
});
