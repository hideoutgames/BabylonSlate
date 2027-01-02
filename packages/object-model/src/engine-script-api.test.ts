import { describe, expect, it } from "vitest";
import { ENGINE_COMPONENT_DESCRIPTORS, ENGINE_DEFAULT_ACTOR_CLASSES } from "@haptic/core";
import {
  DEFAULT_ACTOR_WRAPPER_COLLISIONS,
  ENGINE_CLASS_SCRIPT_APIS,
  engineEventTypeClassIds,
  engineNativeEventsFor,
  engineScriptApiFor,
} from "./engine-script-api";

/**
 * Engine components that graphs reach through dedicated nodes or editor modes instead of
 * catalog members, each with the reason.
 */
const COMPONENTS_WITHOUT_SCRIPT_MEMBERS: Readonly<Record<string, string>> = {
  SaveGameComponent: "Save Game nodes",
  LandscapeComponent: "edited in the Landscape Scene mode",
  FoliageComponent: "painted in the Foliage Scene mode",
  AnimationGraphComponent: "Animation Graph nodes",
  BehaviourTreeComponent: "Behaviour Tree nodes",
  BlockingVolumeComponent: "no settings; its collision is the actor's scale",
  CodeComponent: "its members are the fields and methods of the Code class it runs",
};

describe("default actor wrappers", () => {
  it("give every default actor class its component's variables and functions, and its events as dispatchers, forwarded to the component", () => {
    for (const entry of ENGINE_DEFAULT_ACTOR_CLASSES) {
      const component = engineScriptApiFor(entry.componentClassId);
      const wrappers = engineScriptApiFor(entry.classId);
      if (!component) {
        // A component without members (Blocking Volume) gives its actor none either.
        expect(Object.hasOwn(COMPONENTS_WITHOUT_SCRIPT_MEMBERS, entry.componentClassId), entry.classId).toBe(true);
        expect(wrappers, entry.classId).toBeUndefined();
        continue;
      }
      expect(wrappers?.forwardComponentClassId, entry.classId).toBe(entry.componentClassId);
      expect(wrappers?.variables ?? [], entry.classId).toEqual(component.variables ?? []);
      expect(wrappers?.functions ?? [], entry.classId).toEqual(component.functions ?? []);
      expect((wrappers?.dispatchers ?? []).map((dispatcher) => dispatcher.name), entry.classId)
        .toEqual((component.events ?? []).map((event) => event.name));
      // Never component-bound events or Self lifecycle events: the actor's own come from its parent.
      expect(wrappers?.events, entry.classId).toBeUndefined();
      expect(wrappers?.nativeEvents, entry.classId).toBeUndefined();
    }
  });

  it("records no member left out for a name its parent declares", () => {
    // A 2D element's parent declares Item Index and Layer Camera; no component member takes either name today.
    expect(DEFAULT_ACTOR_WRAPPER_COLLISIONS).toEqual({});
  });

  it("names the wrappers after the component's members", () => {
    expect(engineScriptApiFor("2DTextActor")?.functions?.map((fn) => fn.runtime)).toEqual(["setText"]);
    expect(engineScriptApiFor("2DTextActor")?.variables).toContainEqual({ name: "Text", typeId: "string", propertyKey: "text" });
    expect(engineScriptApiFor("2DButtonActor")?.dispatchers?.map((dispatcher) => dispatcher.name)).toEqual(
      ["On Mouse Enter", "On Mouse Leave", "On Click", "On Press Start", "On Press End", "On Focus Enter", "On Focus Leave", "On Focus Activate"]);
    expect(engineScriptApiFor("2DSliderActor")?.dispatchers?.map((dispatcher) => dispatcher.name)).toContain("On Value Changed");
  });

  it("give a 2D control actor's change events the values the event passes, so Assign's custom event has them as outputs", () => {
    const cases: Array<[string, string, Array<[string, string]>]> = [
      ["2DSliderActor", "On Value Changed", [["value", "float"]]],
      ["2DNumericInputActor", "On Value Changed", [["value", "float"]]],
      ["2DProgressBarActor", "On Value Changed", [["value", "float"]]],
      ["2DRangeSliderActor", "On Range Changed", [["lowerValue", "float"], ["upperValue", "float"]]],
      ["2DCheckboxActor", "On Checked Changed", [["checked", "bool"]]],
      ["2DRadioButtonActor", "On Checked Changed", [["checked", "bool"]]],
      ["2DToggleActor", "On Checked Changed", [["checked", "bool"]]],
      ["2DTextInputActor", "On Text Changed", [["text", "string"]]],
      ["2DTextInputActor", "On Text Submitted", [["text", "string"]]],
      ["2DDropdownActor", "On Selection Changed", [["index", "int"], ["value", "string"]]],
    ];
    for (const [classId, name, pins] of cases) {
      const dispatcher = engineScriptApiFor(classId)?.dispatchers?.find((entry) => entry.name === name);
      expect(dispatcher?.pins.map((pin) => [pin.name, pin.typeId, pin.direction]), `${classId} ${name}`)
        .toEqual(pins.map(([pinName, typeId]) => [pinName, typeId, "in"]));
    }
  });

  it("keeps engine events bound to components only, never to the actors that forward them", () => {
    expect(engineEventTypeClassIds()["flow.event.onClick"]).toEqual(["2DButtonComponent"]);
    // The 2D Text Actor's lifecycle events are its parent's, the Scene Layer Actor's.
    expect(engineNativeEventsFor(["2DTextActor", "SceneLayerActor", "Actor", "Object"]))
      .toBe(engineScriptApiFor("SceneLayerActor")?.nativeEvents);
  });
});

describe("engine script API catalog", () => {
  it("gives every engine component script members unless it is listed with a reason", () => {
    const listed = new Set(ENGINE_CLASS_SCRIPT_APIS.map((api) => api.classId));
    const missing = ENGINE_COMPONENT_DESCRIPTORS.map((descriptor) => descriptor.classId)
      .filter((classId) => !listed.has(classId) && !Object.hasOwn(COMPONENTS_WITHOUT_SCRIPT_MEMBERS, classId));
    expect(missing).toEqual([]);
    // An exemption that gained members is stale.
    expect(Object.keys(COMPONENTS_WITHOUT_SCRIPT_MEMBERS).filter((classId) => listed.has(classId))).toEqual([]);
  });

  it("gives every 2D element with an Opacity one Opacity variable, its own value, and containers no Tint", () => {
    const variables = (classId: string) => engineScriptApiFor(classId)?.variables?.map((variable) => variable.propertyKey) ?? [];
    for (const classId of ["2DVerticalBoxComponent", "2DSizeBoxComponent", "2DGridPanelComponent", "2DMaskPanelComponent", "2DSafeAreaComponent",
      "2DScrollBoxComponent", "2DVirtualizedListComponent", "2DButtonComponent", "2DPostProcessingPanelComponent", "2DTextureComponent", "2DSliderComponent"]) {
      expect(variables(classId).filter((key) => key === "opacity"), classId).toEqual(["opacity"]);
    }
    expect(variables("2DGridPanelComponent")).not.toContain("tint");
    for (const classId of ["2DSpacerComponent", "2DMaskComponent", "2DFocusTargetComponent"]) expect(variables(classId), classId).not.toContain("opacity");
  });

  it("exposes NavMesh bake settings, the Mesh Component's Inside Frustum and the 2D Joystick's vector read-only, and Scene Streaming's settings", () => {
    const names = (classId: string) =>
      engineScriptApiFor(classId)?.variables?.map((variable) => `${variable.name}${variable.getOnly ? " (get)" : ""}`);
    expect(names("NavMeshComponent")).toEqual(["Type (get)", "Cell Size (get)", "Cell Height (get)", "Walkable Slope Angle (get)",
      "Walkable Height (get)", "Walkable Climb (get)", "Walkable Radius (get)"]);
    expect(names("NavMeshBlockerComponent")).toEqual(["Dynamic (get)", "Kind", "Area", "Cost"]);
    // Measured by the renderer, so scripts read it and never write it.
    expect(names("MeshComponent")).toContain("Inside Frustum (get)");
    // The joystick's stick, as a 2D Input Axis reports it.
    expect(engineScriptApiFor("2DJoystickComponent")?.variables).toContainEqual(
      { name: "Movement Vector 2D", typeId: "vec2", propertyKey: "movementVector2D", getOnly: true });
    expect(engineScriptApiFor("SceneStreamingComponent")?.variables).toEqual([
      { name: "Target Scene", typeId: "asset", typeClassId: "Scene", propertyKey: "sceneGuid" },
      ...[["Persistent State", "bool", "persistentState"], ["Auto Load", "bool", "autoLoad"], ["Bounds Center", "vec3", "boundsCenter"], ["Bounds Size", "vec3", "boundsSize"], ["Load Distance", "float", "loadDistance"],
        ["Unload Distance", "float", "unloadDistance"], ["Unload Delay", "float", "unloadDelay"]].map(([name, typeId, propertyKey]) => ({ name, typeId, propertyKey })),
    ]);
  });

  it("maps event types onto the classes that expose them", () => {
    const types = engineEventTypeClassIds();
    expect(types["flow.event.onClick"]).toEqual(["2DButtonComponent"]);
    expect(types["flow.event.beginOverlap"]).toEqual(["ColliderComponent"]);
    expect(types["flow.event.textChanged"]).toEqual([
      "Text3DComponent",
      "2DTextComponent",
      "2DRichTextComponent",
    ]);
    expect(types["flow.event.audioFinished"]).toEqual(["AudioComponent"]);
    expect(types["flow.event.beginPlay"]).toBeUndefined();
    // Native lifecycle events must never demand a component binding.
    for (const eventType of [
      "flow.event.init",
      "flow.event.tick",
      "flow.event.sceneExit",
      "flow.event.sceneLoaded",
      "flow.event.sceneActorSpawned",
    ]) {
      expect(types[eventType]).toBeUndefined();
    }
  });

  it("resolves native lifecycle events from the nearest engine class in the ancestry", () => {
    const typesFor = (ancestry: string[]) =>
      engineNativeEventsFor(ancestry).map((event) => event.eventType);
    const gameInstance = typesFor(["MyGame", "GameInstance", "Object"]);
    // A user subsystem chain (user parent first) inherits GameSubsystem's set,
    // which has full Game Instance parity.
    expect(
      typesFor(["Inventory", "BaseInventory", "GameSubsystem", "Subsystem", "Object"]),
    ).toEqual(gameInstance);
    const sceneSubsystem = typesFor(["Weather", "SceneSubsystem", "Subsystem", "Object"]);
    expect(sceneSubsystem).toEqual(expect.arrayContaining([
      "flow.event.init",
      "flow.event.end",
      "flow.event.sceneLoaded",
      "flow.event.sceneActorDestroyed",
    ]));
    // Scene-scoped subsystems do not receive the session-level scene hooks.
    expect(sceneSubsystem).not.toContain("flow.event.sceneExit");
    expect(typesFor(["Hero", "Actor", "Object"])).toEqual(["flow.event.stateRestored", "flow.event.navigationGenerationFinished", "flow.event.portalTraveled"]);
    expect(typesFor(["Subsystem", "Object"])).toEqual([]);
    // Host-only functions stay off subsystem catalog entries (no stray Call rows).
    expect(engineScriptApiFor("GameSubsystem")?.functions).toBeUndefined();
    expect(engineScriptApiFor("SceneSubsystem")?.functions).toBeUndefined();
  });
});
