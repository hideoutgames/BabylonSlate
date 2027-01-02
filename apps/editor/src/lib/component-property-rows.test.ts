import { portalLinkFromId, portalLinkId, portalLinkItems } from "./portal-links";
import { emptySkyboxFaces, ENGINE_COMPONENT_CLASS_IDS, isDefaultActorClassId, parseLandscapeProperties, serializeLandscapeProperties, UI_CONTROL_2D_CLASS_IDS } from "@haptic/core";
import { describe, expect, it, vi } from "vitest";
import type { SerializedComponent } from "@haptic/core";
import { mergePropertyRows, type PropertyRow } from "@haptic/editor-kit";
import { defaultPropertiesFor } from "../panels/add-component-catalog";
import { MODEL_MATERIALS_PICKER_VALUE, patchInspectorComponentField, patchInspectorComponentProperty } from "./mesh-material-properties";
import { jsonEqual, overriddenComponentFields } from "./component-overrides";
import { particleParameterOverrideRows } from "./particle-parameter-override-rows";
import { componentRenderTransformPropertyRows } from "./render-transform-property-rows";
import { componentMaterialDomain } from "./material-asset-filters";
import type { ComponentPropertyUpdate } from "./component-property-row-helpers";
import {
  componentPropertyRows,
  componentPropertySections,
  gameInstanceClassEntries,
  subclassClassEntries,
  type ComponentPropertyContext,
} from "./component-property-rows";

function rowsFor(
  component: SerializedComponent,
  context: Partial<ComponentPropertyContext> = {},
  template?: SerializedComponent,
) {
  const update = vi.fn();
  const onPickAsset = vi.fn();
  const { layout, own } = componentPropertySections(
    "actor-1",
    component,
    update,
    {
      sortingLayers: ["Background", "Default", "UI"],
      assetLabel: (guid) =>
        guid === "mesh-1"
          ? "Rock"
          : guid === "sprite-1"
            ? "Hero"
            : guid === "graph-1"
                ? "Locomotion"
                : guid === "tile-1"
                  ? "Overworld"
                  : guid === "sfx-1"
                    ? "Jump"
                      : guid === "fx-1"
                        ? "Fire"
                        : guid === "font-1"
                          ? "Display"
                          : undefined,
      assetType: (guid) =>
        guid === "mesh-1"
          ? "Model"
          : guid === "sprite-1"
            ? "Sprite"
            : guid === "graph-1"
                ? "AnimationGraph3D"
                : guid === "tile-1"
                  ? "Tilemap"
                  : guid === "tree-1"
                    ? "BehaviourTree"
                    : guid === "bb-1"
                      ? "Blackboard"
                      : guid === "sfx-1"
                        ? "Audio"
                        : guid === "fx-1"
                          ? "ParticleSystem"
                          : guid === "font-1"
                            ? "Font"
                            : undefined,
      physicsWorld: "3d",
      collisionLayers: ["Default"],
      onPickAsset,
      ...context,
    },
    template,
  );
  return { rows: [...layout, ...own], update, onPickAsset };
}

it("ids every component's rows by actor and component, which a multi-selection matches them after", () => {
  const strays = ENGINE_COMPONENT_CLASS_IDS.flatMap((classId) =>
    rowsFor({ id: "part", classId, properties: defaultPropertiesFor(classId) }).rows
      .filter((row) => !row.id.startsWith("actor-1-part-")).map((row) => `${classId} ${row.id}`));
  expect(strays).toEqual([]);
});

it("stores no Bone Radius a Ragdoll cannot be read with again", () => {
  const { rows, update } = rowsFor({ id: "ragdoll", classId: "RagdollComponent", properties: {} });
  const radius = rows.find((row) => row.label === "Bone Radius");
  if (radius?.kind !== "number") throw new Error("Bone Radius is not a number row");
  radius.onChange(0.05);
  expect(update).toHaveBeenLastCalledWith("radius", 0.1);
  expect(radius.min).toBe(0.1);
});

describe("NavMesh Type", () => {
  const navMesh = (properties: Record<string, unknown>) => rowsFor({ id: "nav", classId: "NavMeshComponent", properties });

  it("comes first, offers three types, and stores the pick", () => {
    const nav = navMesh({});
    const type = nav.rows[0]!;
    expect(type).toMatchObject({
      kind: "enum", label: "Type", value: "static",
      options: [{ value: "static", label: "Static" }, { value: "dynamicObstacles", label: "Dynamic Obstacles" }, { value: "dynamic", label: "Dynamic" }],
    });
    if (type.kind !== "enum") throw new Error("Type is not an enum row");
    type.onChange("dynamicObstacles");
    expect(nav.update).toHaveBeenCalledWith("type", "dynamicObstacles");
    expect(navMesh({ type: "dynamicObstacles" }).rows[0]).toMatchObject({ label: "Type", value: "dynamicObstacles" });
  });

  it("shows Generate for Static only, since Dynamic Obstacles always bakes in tiles", () => {
    const labels = (type: string) => navMesh({ type, tiled: true }).rows.map((row) => row.label);
    expect(labels("static")).toContain("Generate");
    expect(labels("dynamicObstacles")).toEqual(labels("static").filter((label) => label !== "Generate"));
  });

  it("shows nothing of a bake for Dynamic, whose Bounds limit what the game builds", () => {
    const labels = (type: string) => navMesh({ type }).rows.map((row) => row.label);
    expect(labels("dynamic")).toEqual(labels("static").filter((label) => label !== "Generate" && label !== "Auto Bake on Save").map((label) => label.replace("Bake Bounds", "Bounds")));
  });

  it("says that a baked type takes effect at the next bake, and that Dynamic needs none", () => {
    const description = (type: string) => navMesh({ type }).rows[0]!.description;
    expect([description("static"), description("dynamicObstacles")].every((text) => text?.startsWith("Takes effect at the next bake"))).toBe(true);
    expect(description("dynamic")).toBe("Built while the game runs, and follows changes to the level.");
  });

  it("says that a baked mesh does not reach streamed Scenes, where the Scene has some", () => {
    const status = (type: string, sceneStreams: boolean) => {
      const row = rowsFor({ id: "nav", classId: "NavMeshComponent", properties: { type } }, { sceneStreams }).rows[0]!;
      return "status" in row ? row.status : undefined;
    };
    const said = "Agents do not walk in streamed Scenes. Dynamic covers them.";
    expect([status("static", true), status("dynamicObstacles", true), status("dynamic", true), status("static", false)]).toEqual([said, said, undefined, undefined]);
  });
});

describe("NavMesh Plane", () => {
  const navMesh = (properties: Record<string, unknown>, physicsWorld: "2d" | "3d" = "3d") =>
    rowsFor({ id: "nav", classId: "NavMeshComponent", properties }, { physicsWorld });
  const rowOf = ({ rows }: ReturnType<typeof navMesh>, label: string) => rows.find((row) => row.label === label);

  it("offers Ground and 2D, and stores the pick", () => {
    const nav = navMesh({ plane: "xz" });
    const plane = rowOf(nav, "Plane")!;
    expect(plane).toMatchObject({
      kind: "enum", label: "Plane", value: "xz",
      options: [{ value: "xz", label: "Ground (X/Z)" }, { value: "xy", label: "2D (X/Y)" }],
    });
    if (plane.kind !== "enum") throw new Error("Plane is not an enum row");
    plane.onChange("xy");
    expect(nav.update).toHaveBeenCalledWith("plane", "xy");
  });

  it("says so, and only then, when the Physics World simulates on the other plane", () => {
    const status = (plane: "xz" | "xy", physicsWorld: "2d" | "3d") => rowOf(navMesh({ plane }, physicsWorld), "Plane")?.status;
    expect(status("xz", "3d")).toBeUndefined();
    expect(status("xy", "2d")).toBeUndefined();
    expect(status("xz", "2d")).toBe("This Scene's Physics World is 2D (Rapier), so characters may not follow this NavMesh.");
    expect(status("xy", "3d")).toBe("This Scene's Physics World is 3D (Havok), so characters may not follow this NavMesh.");
  });

  it("shows on 2D only the settings its bake uses, with Bake Bounds as X and Y", () => {
    const stored = { bakeBoundsMin: { x: -100, y: -200, z: -300 }, walkableClimb: 400 };
    const labels = (plane: "xz" | "xy") => navMesh({ ...stored, plane }).rows.map((row) => row.label);
    const hidden = ["Cell Height", "Walkable Slope Angle", "Walkable Height", "Walkable Climb", "Detail Sample Distance", "Detail Sample Max Error"];
    expect(labels("xz")).toEqual(expect.arrayContaining(hidden));
    expect(labels("xy")).toEqual(labels("xz").filter((label) => !hidden.includes(label)));

    const flat = navMesh({ ...stored, plane: "xy" });
    const min = rowOf(flat, "Bake Bounds Min");
    if (min?.kind !== "vector3") throw new Error("Bake Bounds Min is not a vector row");
    expect(min).toMatchObject({ axes: ["X", "Y"], value: [-100, -200, 0], defaultValue: [-5000, -1000, 0] });
    // The stored Z waits for Ground, as the hidden settings do.
    min.onChange([-50, -60, 0]);
    expect(flat.update).toHaveBeenCalledWith("bakeBoundsMin", { x: -50, y: -60, z: -300 });
    const ground = navMesh({ ...stored, plane: "xz" });
    expect(rowOf(ground, "Bake Bounds Min")).toMatchObject({ value: [-100, -200, -300] });
    expect(rowOf(ground, "Walkable Climb")).toMatchObject({ value: 400 });
  });

  it("offers no Reset for Bake Bounds an instance shares with its Class on 2D, where the Class's stored Z is not shown", () => {
    const component: SerializedComponent = { id: "nav", classId: "NavMeshComponent", properties: { ...defaultPropertiesFor("NavMeshComponent", "2d"), bakeBoundsMin: { x: -100, y: -200, z: -300 } } };
    const reset = (shared: SerializedComponent, label: string) => {
      const row = rowsFor(component, { physicsWorld: "2d" }, shared).rows.find((entry) => entry.label === label);
      if (row?.kind !== "vector3") throw new Error(`${label} is not a vector row`);
      return { value: row.value, target: row.defaultValue };
    };
    for (const label of ["Bake Bounds Min", "Bake Bounds Max"]) {
      const { value, target } = reset(structuredClone(component), label);
      expect(target).toEqual(value);
    }
    // The Class's own X still is a target.
    const moved = { ...component, properties: { ...component.properties, bakeBoundsMin: { x: -7, y: -200, z: 55 } } };
    expect(reset(moved, "Bake Bounds Min")).toEqual({ value: [-100, -200, 0], target: [-7, -200, 0] });
  });

  it("says what a Detail Sample Distance between 0 and one cell bakes as", () => {
    const status = (detailSampleDist: number) => rowOf(navMesh({ detailSampleDist }), "Detail Sample Distance")?.status;
    expect([status(0), status(0.5), status(1), status(6)]).toEqual([undefined, "Under one cell, so it bakes as 1.", undefined, undefined]);
  });
});

it("authors a Post-Processing Panel with Enabled and a post-process Material picker, and no raw rows", () => {
  const { rows, update, onPickAsset } = rowsFor({ id: "panel", classId: "2DPostProcessingPanelComponent",
    properties: { ...defaultPropertiesFor("2DPostProcessingPanelComponent"), materialGuid: "blur" } });
  // A Post-Processing Panel draws a rectangle, so its children get its Container rows (its Layout section, first); it is
  // scale-sized, so it may size to them.
  // Like every 2D component it ends with its Visibility.
  expect(rows.map((row) => row.label)).toEqual(["Content Padding", "Size to Content", "Clipping", "Enabled", "Material", "Opacity", "Visibility"]);
  const enabled = rows.find((row) => row.label === "Enabled");
  const material = rows.find((row) => row.label === "Material");
  if (enabled?.kind !== "boolean" || material?.kind !== "asset") throw new Error("Missing Post-Processing Panel rows");
  expect([enabled.value, material.value]).toEqual([true, "blur"]);
  // Tooltips only: what switching it off does, and what the Material runs over.
  expect(enabled.description).toBeTruthy();
  expect(material.description).toBeTruthy();
  enabled.onChange(false);
  expect(update).toHaveBeenLastCalledWith("enabled", false);
  material.onPick();
  expect(onPickAsset).toHaveBeenLastCalledWith(expect.objectContaining({
    property: "materialGuid", allowedTypes: ["Material", "MaterialInstance"], materialDomain: "postProcess",
  }));
  material.onChange(null);
  expect(update).toHaveBeenLastCalledWith("materialGuid", null);
});

it("edits the joystick's two material references independently with User Interface Material pickers", () => {
  const { rows, update, onPickAsset } = rowsFor({ id: "stick", classId: "2DJoystickComponent",
    properties: { ...defaultPropertiesFor("2DJoystickComponent"), backgroundMaterialGuid: "base", joystickMaterialGuid: "thumb" } });
  const background = rows.find(row => row.label === "Background Material");
  const joystick = rows.find(row => row.label === "Joystick Material");
  if (background?.kind !== "asset" || joystick?.kind !== "asset") throw new Error("Missing joystick material controls");
  expect([background.value, joystick.value]).toEqual(["base", "thumb"]);
  background.onPick();
  expect(onPickAsset).toHaveBeenLastCalledWith(expect.objectContaining({ property: "backgroundMaterialGuid", allowedTypes: ["Material", "MaterialInstance"], materialDomain: "ui" }));
  joystick.onPick();
  expect(onPickAsset).toHaveBeenLastCalledWith(expect.objectContaining({ property: "joystickMaterialGuid", allowedTypes: ["Material", "MaterialInstance"], materialDomain: "ui" }));
  joystick.onChange(null);
  expect(update).toHaveBeenLastCalledWith("joystickMaterialGuid", null);
  const axis = rows.find(row => row.label === "Horizontal Axis");
  if (axis?.kind !== "enum") throw new Error("Missing joystick axis control");
  axis.onChange("dpad-x");
  expect(update).toHaveBeenLastCalledWith("horizontalControl", "dpad-x");
});

it("asks for User Interface Materials on 2D Material, Material Panel and control parts, never for Textures", () => {
  const picks = (classId: string, properties: Record<string, unknown> = {}) => {
    const { rows, onPickAsset } = rowsFor({ id: "widget", classId, properties: { ...defaultPropertiesFor(classId), ...properties } });
    for (const row of rows) if (row.kind === "asset") row.onPick();
    return onPickAsset.mock.calls.map(([request]) => [request.property, request.materialDomain]);
  };
  expect(picks("2DMaterialComponent")).toEqual([["materialGuid", "ui"]]);
  expect(picks("2DPanelComponent", { source: "material" })).toEqual([["materialGuid", "ui"]]);
  expect(picks("2DPanelComponent", { source: "texture" })).toEqual([["textureGuid", undefined]]);
  expect(picks("2DButtonComponent")).toEqual([["normalMaterialGuid", "ui"], ["hoveredMaterialGuid", "ui"], ["pressedMaterialGuid", "ui"],
    ["disabledMaterialGuid", "ui"], ["focusedMaterialGuid", "ui"]]);
  expect(picks("2DProgressBarComponent")).toEqual([
    ["backgroundMaterialGuid", "ui"], ["backgroundTextureGuid", undefined], ["disabledMaterialGuid", "ui"],
    ["trackMaterialGuid", "ui"], ["trackTextureGuid", undefined],
    ["fillMaterialGuid", "ui"], ["fillTextureGuid", undefined],
  ]);
});

it("gives a 2D Button a Material row per state, empty by default, and Is Enabled, on by default", () => {
  const { rows, update } = rowsFor({ id: "hit", classId: "2DButtonComponent", properties: defaultPropertiesFor("2DButtonComponent") });
  const labels = rows.map((row) => row.label);
  const first = labels.indexOf("Normal Material");
  expect(labels.slice(first, first + 6)).toEqual(["Normal Material", "Hovered Material", "Pressed Material", "Disabled Material", "Focused Material", "Is Enabled"]);
  for (const row of rows.slice(first, first + 5)) expect(row).toMatchObject({ kind: "asset", value: null });
  const enabled = rows.find((row) => row.label === "Is Enabled");
  if (enabled?.kind !== "boolean") throw new Error("Missing Is Enabled");
  expect(enabled.value).toBe(true);
  enabled.onChange(false);
  expect(update).toHaveBeenLastCalledWith("enabled", false);
  // Its runtime state is no row.
  expect(labels.some((label) => /^(Hovered|Pressed|Focused|Enabled)$/.test(label))).toBe(false);
});

it("edits capture settings through typed controls and keeps actor filtering opt-in", () => {
  const { rows, update, onPickAsset } = rowsFor({ id: "capture", classId: "RenderTargetCaptureComponent", properties: defaultPropertiesFor("RenderTargetCaptureComponent") });
  const target = rows.find((row) => row.label === "Render Target");
  if (target?.kind !== "asset") throw new Error("Missing Render Target picker");
  target.onPick();
  expect(onPickAsset).toHaveBeenCalledWith(expect.objectContaining({ property: "renderTargetGuid", allowedTypes: ["RenderTarget"] }));
  const filter = rows.find((row) => row.label === "Capture Only Actors");
  if (filter?.kind !== "boolean") throw new Error("Missing capture filter");
  expect(filter.value).toBe(false);
  filter.onChange(true);
  expect(update).toHaveBeenCalledWith("captureOnlyActors", true);
  const quality = rows.find((row) => row.label === "Quality");
  if (quality?.kind !== "enum") throw new Error("Missing capture quality");
  expect(quality.value).toBe("fast");
  expect(quality.options.map((option) => option.label)).toEqual(["Fast", "High Quality", "Full Quality"]);
  quality.onChange("fullQuality");
  expect(update).toHaveBeenCalledWith("quality", "fullQuality");
  const rate = rows.find((row) => row.label === "Update Rate");
  if (rate?.kind !== "enum") throw new Error("Missing capture Update Rate");
  expect([rate.value, rate.disabled]).toEqual(["everyFrame", false]);
  expect(rate.options.map((option) => option.label)).toEqual(["Every Frame", "Every 2nd Frame", "Every 4th Frame"]);
  rate.onChange("every4thFrame");
  expect(update).toHaveBeenCalledWith("updateRate", "every4thFrame");
  // A capture that only draws when a script asks has no rate to keep.
  const manual = rowsFor({ id: "capture", classId: "RenderTargetCaptureComponent",
    properties: { ...defaultPropertiesFor("RenderTargetCaptureComponent"), captureEveryFrame: false } }).rows;
  expect(manual.find((row) => row.label === "Update Rate")).toMatchObject({ kind: "enum", disabled: true });
});

it("links a Portal to another, to itself or to none, and says when the other is gone", () => {
  const portal = (linkTo: unknown) => ({ id: "opening", classId: "PortalComponent", properties: { ...defaultPropertiesFor("PortalComponent"), linkTo } });
  const reference = (actorId: string, componentId = "opening") => ({ $sceneValue: "reference", actorId, componentId });
  const onPickActor = vi.fn();
  const context = {
    onPickActor,
    actorLabel: (id: string) => ({ "actor-1": "Hall", garden: "Garden", rooms: "Rooms" })[id],
    actorComponents: (id: string) => id === "garden" ? [portal(null)] : id === "rooms" ? [portal(null), { ...portal(null), id: "second" }] : [],
  };
  const linkRow = (linkTo: unknown, given: Parameters<typeof rowsFor>[1] = context) => {
    const { rows, update } = rowsFor(portal(linkTo), given);
    const row = rows.find((entry) => entry.label === "Link to");
    if (row?.kind !== "asset") throw new Error("Missing Portal Link to");
    return { row, update };
  };
  expect(linkRow(reference("garden")).row.displayLabel).toBe("Garden");
  expect(linkRow(reference("rooms", "second")).row.displayLabel).toBe("Rooms: Portal 2");
  expect(linkRow(reference("actor-1")).row.displayLabel).toBe("Self");
  expect(linkRow(reference("garden", "removed")).row.displayLabel).toBe("Missing Portal");
  const { row, update } = linkRow(null);
  expect(row.value).toBeNull();
  row.onPick();
  expect(onPickActor).toHaveBeenCalledWith("opening");
  row.onChange(portalLinkId({ actorId: "garden", componentId: "opening" }));
  expect(update).toHaveBeenLastCalledWith("linkTo", reference("garden"));
  row.onChange(null);
  expect(update).toHaveBeenLastCalledWith("linkTo", null);
  // A Class has no scene to choose from.
  expect(linkRow(null, {}).row.disabled).toBe(true);
});

it("offers a Portal every other Portal of the scene, itself and none", () => {
  const actor = (id: string, portals: number) => ({ id, components: Array.from({ length: portals }, (_, index) => ({ id: `${id}-${index}`, classId: "PortalComponent", properties: {} })) });
  const names = new Map([["hall", "Hall"], ["rooms", "Rooms"], ["crate", "Crate"]]);
  const items = portalLinkItems([actor("hall", 1), actor("rooms", 2), actor("crate", 0)], names, { actorId: "rooms", componentId: "rooms-0" });
  expect(items.map(({ label }) => label)).toEqual(["None", "Self", "Hall", "Rooms: Portal 2"]);
  expect(items.map(({ id }) => portalLinkFromId(id))).toEqual([
    null, { actorId: "rooms", componentId: "rooms-0" }, { actorId: "hall", componentId: "hall-0" }, { actorId: "rooms", componentId: "rooms-1" },
  ]);
});

it("links a Portal into a streamed Scene, which then has a Link Back", () => {
  const stored = { $sceneValue: "streamedReference", streamingActorId: "cave", streamedActor: "door", streamedComponent: "opening" };
  const opening = { id: "opening", classId: "PortalComponent", properties: {} }, portal = (linkTo: unknown) => ({ ...opening, properties: { ...defaultPropertiesFor("PortalComponent"), linkTo } });
  const source = { streamingActorId: "cave", name: "Cave Stream", actors: [{ id: "door", components: [opening] }, { id: "crate", components: [] }], names: new Map([["door", "Door"]]) };
  const rowsWith = (streamedPortals: ComponentPropertyContext["streamedPortals"], linkTo: unknown = stored) => {
    const { rows, update } = rowsFor(portal(linkTo), { onPickActor: () => {}, streamedPortals });
    return { rows, update, label: (rows.find((row) => row.label === "Link to") as Extract<PropertyRow, { kind: "asset" }>).displayLabel };
  };
  expect(rowsWith(() => source).label).toBe("Cave Stream: Door");
  expect(rowsWith(() => "reading").label).toBe("Reading Scene");
  expect(rowsWith(() => null).label).toBe("Missing Portal");
  expect(rowsWith(() => ({ ...source, actors: [] })).label).toBe("Missing Portal");
  const { rows, update } = rowsWith(() => source), back = rows.find((row) => row.label === "Link Back");
  if (back?.kind !== "boolean") throw new Error("Missing Link Back");
  expect(back.value).toBe(true);
  back.onChange(false);
  expect(update).toHaveBeenCalledWith("linkBack", false);
  expect(rowsWith(() => source, null).rows.some((row) => row.label === "Link Back")).toBe(false);

  const items = portalLinkItems([{ id: "hall", components: [opening] }], new Map([["hall", "Hall"]]), { actorId: "hall", componentId: "opening" }, [source]);
  expect(items.map(({ label, group }) => [label, group])).toEqual([["None", undefined], ["Self", undefined], ["Cave Stream: Door", "Portals in Streamed Scenes"]]);
  expect(portalLinkFromId(items[2]!.id)).toEqual({ streamingActorId: "cave", actorId: "door", componentId: "opening" });
});

it("edits a Mirror's Update Rate", () => {
  const { rows, update } = rowsFor({ id: "mirror", classId: "MirrorComponent", properties: defaultPropertiesFor("MirrorComponent") });
  const rate = rows.find((row) => row.label === "Update Rate");
  if (rate?.kind !== "enum") throw new Error("Missing Mirror Update Rate");
  expect(rate.value).toBe("everyFrame");
  rate.onChange("every2ndFrame");
  expect(update).toHaveBeenCalledWith("updateRate", "every2ndFrame");
});

it("edits Global Water Volume settings without exposing finite bounds", () => {
  const { rows, update } = rowsFor({ id: "global", classId: "GlobalWaterVolumeComponent", properties: {} });
  expect(rows.some((row) => row.label === "Width" || row.label === "Length")).toBe(false);
  const depth = rows.find((row) => row.label === "Depth");
  if (depth?.kind !== "number") throw new Error("Missing global water controls");
  depth.onChange(42);
  expect(update).toHaveBeenLastCalledWith("depth", 42);
});

it.each(["WaterRiverComponent", "SplineComponent"])("edits %s through typed XYZ rows and extends from its last point", (classId) => {
  const properties = { points: [[0, 3, 0], [4, 2, 8]] };
  const { rows, update } = rowsFor({ id: "path", classId, properties });
  const point = rows.find((row) => row.label === "Path Point 2");
  const count = rows.find((row) => row.label === "Path Point Count");
  const curvature = rows.find((row) => row.label === "Curvature");
  if (point?.kind !== "vector3" || count?.kind !== "number" || curvature?.kind !== "number") throw new Error("Path controls missing");
  point.onChange([4, 1, 9]);
  expect(update).toHaveBeenLastCalledWith("points", [[0, 3, 0], [4, 1, 9]]);
  count.onChange(3);
  // A new point continues 5 m (500 units) along Z from the last one.
  expect(update).toHaveBeenLastCalledWith("points", [[0, 3, 0], [4, 2, 8], [4, 2, 508]]);
  curvature.onChange(0.25);
  expect(update).toHaveBeenLastCalledWith("curvature", 0.25);
  expect(properties.points).toEqual([[0, 3, 0], [4, 2, 8]]);
});

it("keeps per-point river width editing alongside the shared path controls", () => {
  const { rows, update } = rowsFor({ id: "river", classId: "WaterRiverComponent", properties: { points: [[0, 3, 0], [4, 2, 8]], widthScales: [0.75, 1.5] } });
  const width = rows.find((row) => row.label === "Path Point 2 Width Scale");
  if (width?.kind !== "number") throw new Error("River width control missing");
  width.onChange(2.5);
  expect(update).toHaveBeenLastCalledWith("widthScales", [0.75, 2.5]);
});

it("bounds path point counts and preserves existing points when truncating", () => {
  const { rows, update } = rowsFor({ id: "spline", classId: "SplineComponent", properties: { points: [[0, 0, 0], [1, 2, 3], [4, 5, 6]] } });
  const count = rows.find((row) => row.label === "Path Point Count");
  if (count?.kind !== "number") throw new Error("Path count missing");
  count.onChange(0);
  expect(update).toHaveBeenLastCalledWith("points", [[0, 0, 0], [1, 2, 3]]);
  count.onChange(129);
  const extended = update.mock.lastCall?.[1] as number[][];
  expect(extended).toHaveLength(128);
  expect(extended.slice(0, 3)).toEqual([[0, 0, 0], [1, 2, 3], [4, 5, 6]]);
  expect(extended.at(-1)).toEqual([4, 5, 6 + 125 * 500]);
  update.mockClear();
  count.onChange(Number.POSITIVE_INFINITY);
  expect(update).not.toHaveBeenCalled();
});

it("allows closing a spline only when at least three points are available", () => {
  const initial = rowsFor({ id: "spline", classId: "SplineComponent", properties: defaultPropertiesFor("SplineComponent") });
  expect(initial.rows.find((row) => row.label === "Closed Loop")).toMatchObject({ kind: "boolean", value: false, disabled: true });
  const { rows, update } = rowsFor({ id: "spline", classId: "SplineComponent", properties: { points: [[0, 0, 0], [1, 2, 3], [4, 5, 6]] } });
  const closed = rows.find((row) => row.label === "Closed Loop");
  if (closed?.kind !== "boolean") throw new Error("Spline loop control missing");
  expect(closed.disabled).toBe(false);
  closed.onChange(true);
  expect(update).toHaveBeenLastCalledWith("closed", true);
  const loop = rowsFor({ id: "spline", classId: "SplineComponent", properties: { closed: true, points: [[0, 0, 0], [1, 2, 3], [4, 5, 6]] } });
  const count = loop.rows.find((row) => row.label === "Path Point Count");
  if (count?.kind !== "number") throw new Error("Loop point count missing");
  count.onChange(2);
  expect(loop.update).toHaveBeenLastCalledWith("points", [[0, 0, 0], [1, 2, 3], [4, 5, 6]]);
});

it("edits a Water Removal Volume with only the sizes its shape uses", () => {
  const box = rowsFor({ id: "cut", classId: "WaterRemovalVolumeComponent", properties: {} });
  expect(box.rows.map((row) => row.label)).toEqual(["Enabled", "Shape", "Width", "Height", "Length"]);
  const shape = box.rows.find((row) => row.label === "Shape");
  if (shape?.kind !== "enum") throw new Error("Missing shape control");
  expect(shape.options.map((option) => option.label)).toEqual(["Box", "Sphere", "Cylinder", "Capsule"]);
  shape.onChange("capsule");
  expect(box.update).toHaveBeenLastCalledWith("shape", "capsule");
  expect(rowsFor({ id: "cut", classId: "WaterRemovalVolumeComponent", properties: { shape: "sphere" } }).rows.map((row) => row.label)).toEqual(["Enabled", "Shape", "Diameter"]);
  expect(rowsFor({ id: "cut", classId: "WaterRemovalVolumeComponent", properties: { shape: "capsule" } }).rows.map((row) => row.label)).toEqual(["Enabled", "Shape", "Diameter", "Height"]);
});

describe("componentPropertyRows", () => {
  it("authors cable endpoints and bounded work while collision stays opt-in", () => {
    const properties = defaultPropertiesFor("CableComponent");
    const cable = { id: "cable", classId: "CableComponent", properties };
    const onPickActor = vi.fn();
    const actorComponents = vi.fn(() => [cable, { id: "hook", classId: "ActorComponent", properties: {} }]);
    const { rows, update, onPickAsset } = rowsFor(cable, { onPickActor, actorComponents });
    const target = rows.find((row) => row.label === "Target Actor");
    const component = rows.find((row) => row.label === "Target Component");
    const end = rows.find((row) => row.label === "End Position");
    const segments = rows.find((row) => row.label === "Segments");
    const collision = rows.find((row) => row.label === "Enable Collision");
    const material = rows.find((row) => row.label === "Material");
    if (target?.kind !== "asset" || component?.kind !== "enum" || end?.kind !== "vector3" || segments?.kind !== "number" || collision?.kind !== "boolean" || material?.kind !== "asset") throw new Error("Missing Cable controls");
    expect(actorComponents).toHaveBeenCalledWith("actor-1");
    expect(component.options.map((option) => option.value)).toEqual(["", "hook"]);
    target.onPick();
    component.onChange("hook");
    end.onChange([2, 1, -1]);
    segments.onChange(200);
    collision.onChange(true);
    material.onPick();
    expect(onPickActor).toHaveBeenCalledWith("cable");
    expect(update.mock.calls).toEqual([["targetComponentId", "hook"], ["endPosition", [2, 1, -1]], ["numSegments", 64], ["enableCollision", true]]);
    expect(onPickAsset).toHaveBeenCalledWith(expect.objectContaining({ property: "materialGuid", allowedTypes: ["Material", "MaterialInstance"] }));
    expect(rows.find((row) => row.label === "Collision Friction")?.disabled).toBe(true);
    expect(rowsFor({ ...cable, properties: { ...properties, enableCollision: true } }).rows.find((row) => row.label === "Collision Friction")?.disabled).toBe(false);
    expect(properties.targetComponentId).toBeNull();
  });

  it("resolves a prefab cable target by source ID and clears the component when its actor changes", () => {
    const cable = { id: "cable", classId: "CableComponent", properties: { targetActorId: "hook-actor", targetComponentId: "prefab-hook" } };
    const actorComponents = vi.fn(() => [{ id: "instance-hook", sourceId: "prefab-hook", classId: "MeshComponent", properties: {} }]);
    const { rows, update } = rowsFor(cable, { actorComponents });
    expect(actorComponents).toHaveBeenCalledWith("hook-actor");
    const target = rows.find((row) => row.label === "Target Component");
    if (target?.kind !== "enum") throw new Error("Missing component picker");
    expect(target.value).toBe("instance-hook");
    target.onChange("");
    expect(update).toHaveBeenCalledWith("targetComponentId", null);
    expect(patchInspectorComponentProperty(cable, "targetActorId", null)).toMatchObject({ targetActorId: null, targetComponentId: null });
  });

  it("attaches a retargeted cable end at the target origin and keeps Self cables from collapsing", () => {
    const cable = { id: "cable", classId: "CableComponent", properties: { endPosition: [3, 0, 0] } };
    const onActor = patchInspectorComponentProperty(cable, "targetActorId", "hook");
    expect(onActor).toMatchObject({ targetActorId: "hook", targetComponentId: null, endPosition: [0, 0, 0] });
    const onComponent = patchInspectorComponentProperty({ ...cable, properties: onActor }, "targetComponentId", "grip");
    expect(onComponent).toMatchObject({ targetActorId: "hook", targetComponentId: "grip", endPosition: [0, 0, 0] });
    // The other actor's origin keeps the zero offset.
    expect(patchInspectorComponentProperty({ ...cable, properties: onComponent }, "targetComponentId", "")).toMatchObject({ targetActorId: "hook", targetComponentId: null, endPosition: [0, 0, 0] });
    // Self with a zero offset would be a zero-length cable: restore the default offset.
    expect(patchInspectorComponentProperty({ ...cable, properties: onComponent }, "targetActorId", null)).toMatchObject({ targetActorId: null, targetComponentId: null, endPosition: [300, 0, 0] });
    const local = patchInspectorComponentProperty(cable, "targetComponentId", "grip");
    expect(local).toMatchObject({ targetComponentId: "grip", endPosition: [0, 0, 0] });
    expect(patchInspectorComponentProperty({ ...cable, properties: local }, "targetComponentId", "")).toMatchObject({ targetComponentId: null, endPosition: [300, 0, 0] });
    // Authored offsets survive a return to Self.
    expect(patchInspectorComponentProperty({ ...cable, properties: { targetActorId: "hook", endPosition: [1, 2, 3] } }, "targetActorId", null)).toMatchObject({ endPosition: [1, 2, 3] });
  });

  it("selects only Scene assets for streaming targets and keeps the cached name out of editable properties", () => {
    const { rows, onPickAsset, update } = rowsFor({ id: "stream", classId: "SceneStreamingComponent", properties: { sceneGuid: "cave", sceneName: "Cave" } }, { assetLabel: () => "Cave", assetType: () => "Scene" });
    expect(rows.map((row) => row.label)).toEqual(["Target Scene", "Auto Load"]);
    const target = rows[0];
    if (target?.kind !== "asset") throw new Error("Missing Target Scene picker");
    expect(target.displayLabel).toBe("Cave");
    target.onPick?.();
    expect(onPickAsset).toHaveBeenCalledWith({ componentId: "stream", property: "sceneGuid", allowedTypes: ["Scene"], title: "Pick Target Scene" });
    target.onChange?.(null);
    expect(update).toHaveBeenCalledWith("sceneGuid", null);
  });

  it("shows a streaming actor's bounds and distances with Auto Load on, and holds them to valid numbers", () => {
    const { rows, update } = rowsFor({ id: "stream", classId: "SceneStreamingComponent", properties: { sceneGuid: "cave", autoLoad: true, loadDistance: 500, unloadDistance: 100 } }, {});
    expect(rows.map((row) => row.label)).toEqual(["Target Scene", "Auto Load", "Bounds Center", "Bounds Size", "Load Distance", "Unload Distance", "Unload Delay"]);
    const numberRow = (label: string) => { const row = rows.find((entry) => entry.label === label); if (row?.kind !== "number") throw new Error(`Missing ${label}`); return row; };
    numberRow("Unload Distance").onChange(300);
    expect(update).toHaveBeenLastCalledWith("unloadDistance", 300);
    numberRow("Load Distance").onChange(-5);
    expect(update).toHaveBeenLastCalledWith("loadDistance", 0);
    const size = rows.find((row) => row.label === "Bounds Size");
    if (size?.kind !== "vector3") throw new Error("Missing Bounds Size");
    size.onChange([10, -20, 30]);
    expect(update).toHaveBeenLastCalledWith("boundsSize", [10, 0, 30], { boundsEdited: true });
  });

  it("says what Auto Load still waits for: a Target Scene, and a camera actor in a 3D Scene without one", () => {
    const status = (properties: Record<string, unknown>, sceneHasCamera?: boolean) => {
      const row = rowsFor({ id: "stream", classId: "SceneStreamingComponent", properties }, { sceneHasCamera }).rows.find((entry) => entry.label === "Auto Load");
      return row?.kind === "boolean" ? row.status : null;
    };
    expect(status({ autoLoad: true })).toBe("Needs a Target Scene.");
    expect(status({ autoLoad: true, sceneGuid: "cave" }, false)).toBe("Waits for a camera actor to look through. This scene has none.");
    for (const quiet of [status({ autoLoad: false }, false), status({ autoLoad: true, sceneGuid: "cave" }, true), status({ autoLoad: true, sceneGuid: "cave" })]) expect(quiet).toBeUndefined();
  });

  it("authors fog shape independently and keeps size, density and edge falloff in valid ranges", () => {
    const properties = { ...defaultPropertiesFor("FogVolumeComponent"), size: [4, 6, 8], density: 0.005 };
    const { rows, update } = rowsFor({ id: "fog", classId: "FogVolumeComponent", properties });
    const shape = rows.find((row) => row.label === "Shape");
    const size = rows.find((row) => row.label === "Size");
    const density = rows.find((row) => row.label === "Density");
    const edge = rows.find((row) => row.label === "Edge Falloff");
    if (shape?.kind !== "enum" || size?.kind !== "vector3" || density?.kind !== "number" || edge?.kind !== "slider") throw new Error("Missing Fog Volume controls");
    shape.onChange("sphere");
    expect(update).toHaveBeenLastCalledWith("shape", "sphere");
    expect(properties.size).toEqual([4, 6, 8]);
    size.onChange([-2, 7, 9]);
    expect(update).toHaveBeenLastCalledWith("size", [0.01, 7, 9]);
    density.onChange(0.000125);
    expect(update).toHaveBeenLastCalledWith("density", 0.000125);
    density.onChange(-1);
    expect(update).toHaveBeenLastCalledWith("density", 0);
    edge.onChange(2);
    expect(update).toHaveBeenLastCalledWith("edgeFalloff", 1);
  });
  it("keeps Decal row tooltips to what the row cannot show, and clamps Fade Angle to 1 to 180 degrees", () => {
    const { rows, update, onPickAsset } = rowsFor({ id: "decal", classId: "DecalComponent", properties: defaultPropertiesFor("DecalComponent") });
    // The Material row offers Decal Materials (and their Instances) only, and creates new ones in that domain.
    const material = rows.find((row) => row.label === "Material");
    if (material?.kind !== "asset") throw new Error("Missing Decal Material row");
    material.onPick?.();
    expect(onPickAsset).toHaveBeenLastCalledWith(expect.objectContaining({ property: "materialGuid", allowedTypes: ["Material", "MaterialInstance"], materialDomain: "decal" }));
    // The look is the Material's: no Texture, Roughness, Blend Mode or Receive Lighting rows of the decal's own.
    expect(rows.map((row) => row.label)).toEqual(["Enabled", "Material", "Tint", "Opacity", "Size", "Fade Angle", "Sort Order", "Cull Distance"]);
    // Rows whose label and control say it all carry no tooltip (row-descriptions rule).
    for (const label of ["Enabled", "Material"]) expect(rows.find((row) => row.label === label)!.description, label).toBeUndefined();
    // Tint and Opacity say how they meet the Material's own values, which the row cannot show.
    for (const label of ["Tint", "Opacity"]) expect(rows.find((row) => row.label === label)!.description, label).toContain("Material");
    // The projection axis is the one thing Size cannot show.
    expect(rows.find((row) => row.label === "Size")?.description).toContain("-Y");
    const fade = rows.find((row) => row.label === "Fade Angle");
    if (fade?.kind !== "slider") throw new Error("Missing Decal Fade Angle");
    expect([fade.min, fade.max]).toEqual([1, 180]);
    fade.onChange(200);
    expect(update).toHaveBeenLastCalledWith("fadeAngle", 180);
    fade.onChange(0);
    expect(update).toHaveBeenLastCalledWith("fadeAngle", 1);
  });
  it("authors independent outline appearance and explicit through-mesh visibility", () => {
    const properties = defaultPropertiesFor("OutlineComponent");
    expect(properties).toEqual({ enabled: true, color: [0.03, 0.03, 0.03], width: 1, throughMeshes: false });
    const { rows, update } = rowsFor({ id: "outline", classId: "OutlineComponent", properties });
    const width = rows.find((row) => row.label === "Width");
    const color = rows.find((row) => row.label === "Color");
    const through = rows.find((row) => row.label === "Render Through Meshes");
    const enabled = rows.find((row) => row.label === "Enabled");
    if (width?.kind !== "number" || color?.kind !== "color" || through?.kind !== "boolean" || enabled?.kind !== "boolean") throw new Error("Missing Outline controls");
    expect(width).toMatchObject({ min: 0.25, max: 8, value: 1 });
    expect(width.description).toContain("output pixels");
    expect(through.value).toBe(false);
    width.onChange(2.375);
    color.onChange([0.1, 0.2, 0.3]);
    through.onChange(true);
    enabled.onChange(false);
    expect(update.mock.calls).toEqual([["width", 2.375], ["color", [0.1, 0.2, 0.3]], ["throughMeshes", true], ["enabled", false]]);
    expect(properties).toEqual(defaultPropertiesFor("OutlineComponent"));
  });
  it("authors spring arm length and gates each lag speed on its lag toggle", () => {
    const properties = { ...defaultPropertiesFor("SpringArmComponent"), enableRotationLag: true };
    const { rows, update } = rowsFor({ id: "arm", classId: "SpringArmComponent", properties });
    expect(rows.map((row) => row.label)).toEqual([
      "Arm Length",
      "Enable Location Lag",
      "Location Lag Speed",
      "Max Location Lag Distance",
      "Enable Rotation Lag",
      "Rotation Lag Speed",
      "Draw Debug Lag",
      "Camera Probe",
      "Probe Size",
      "Probe Channel",
      "Probe Return Speed",
    ]);
    const row = (label: string) => rows.find((entry) => entry.label === label)!;
    for (const label of ["Probe Size", "Probe Channel", "Probe Return Speed"]) expect(row(label).disabled, label).toBe(true);
    expect(row("Location Lag Speed").disabled).toBe(true);
    expect(row("Max Location Lag Distance").disabled).toBe(true);
    expect(row("Rotation Lag Speed").disabled).toBe(false);
    const length = row("Arm Length");
    const debug = row("Draw Debug Lag");
    if (length.kind !== "number" || debug.kind !== "boolean") throw new Error("Missing Spring Arm controls");
    expect(length).toMatchObject({ value: 400, min: 0 });
    length.onChange(7.5);
    debug.onChange(true);
    expect(update.mock.calls).toEqual([["armLength", 7.5], ["drawDebugLag", true]]);
  });
  it("offers the Spring Arm Camera Probe's settings once it is on", () => {
    const properties = { ...defaultPropertiesFor("SpringArmComponent"), cameraProbe: true };
    const { rows, update } = rowsFor({ id: "arm", classId: "SpringArmComponent", properties });
    const row = (label: string) => rows.find((entry) => entry.label === label)!;
    const channel = row("Probe Channel");
    if (channel.kind !== "enum") throw new Error("Missing Probe Channel");
    expect(channel.value).toBe("Static");
    expect(channel.options.map((option) => option.value)).toEqual(["Static", "Dynamic", "Character", "Solid"]);
    for (const label of ["Probe Size", "Probe Channel", "Probe Return Speed"]) expect(row(label).disabled, label).toBe(false);
    channel.onChange("Solid");
    expect(update).toHaveBeenLastCalledWith("probeChannel", "Solid");
  });
  it("authors rectangular emission from one component and explains its unshadowed behavior", () => {
    const { rows, update, onPickAsset } = rowsFor({ id: "area", classId: "AreaRectLightComponent", properties: defaultPropertiesFor("AreaRectLightComponent") });
    expect(rows.find((row) => row.label === "Enabled")?.description).toContain("through walls");
    expect(rows.some((row) => row.label === "Cast Shadows")).toBe(false);
    const width = rows.find((row) => row.label === "Width");
    if (width?.kind !== "number") throw new Error("Missing Width");
    width.onChange(2.5);
    expect(update).toHaveBeenCalledWith("width", 2.5);
    const texture = rows.find((row) => row.label === "Emission Texture");
    if (texture?.kind !== "asset") throw new Error("Missing Emission Texture");
    texture.onPick?.();
    expect(onPickAsset).toHaveBeenCalledWith(expect.objectContaining({ property: "textureGuid", allowedTypes: ["Texture"] }));
  });
  it("shows the imported model material and persists None and model-default reset independently", () => {
    let component: SerializedComponent = {
      id: "mesh", classId: "MeshComponent",
      properties: { meshKind: "box", assetGuid: "model", materialGuid: null },
    };
    const modelSlots = [{ index: 0, name: "Body", materialGuid: "body-map" }];
    const materialRow = () => rowsFor(component, {
      modelMaterialSlots: () => modelSlots,
      assetLabel: (guid) => guid === "body-map" ? "Body Color Map" : undefined,
    }).rows.find((row) => row.id.endsWith("-materialGuid"));
    // Open Asset opens the Model's one Material, though the row's value only stands for it.
    expect(materialRow()).toMatchObject({ displayLabel: "Body Color Map", value: MODEL_MATERIALS_PICKER_VALUE, openGuid: "body-map", inherits: true });

    component = { ...component, properties: patchInspectorComponentProperty(component, "materialGuid", null) };
    expect(materialRow()).toMatchObject({ value: null, placeholder: "None", defaultValue: MODEL_MATERIALS_PICKER_VALUE });
    expect(materialRow()).not.toHaveProperty("openGuid");
    expect(component.properties).toMatchObject({ materialGuid: null, materialSource: "override" });

    component = { ...component, properties: patchInspectorComponentProperty(component, "materialGuid", "scene-material") };
    expect(materialRow()).toMatchObject({ value: "scene-material" });
    component = { ...component, properties: patchInspectorComponentProperty(component, "materialGuid", MODEL_MATERIALS_PICKER_VALUE) };
    expect(materialRow()).toMatchObject({ displayLabel: "Body Color Map", value: MODEL_MATERIALS_PICKER_VALUE });
    expect(component.properties).toMatchObject({ materialGuid: null });
    expect(component.properties).not.toHaveProperty("materialSource");
    expect(modelSlots).toEqual([{ index: 0, name: "Body", materialGuid: "body-map" }]);
  });

  it("keeps multi-slot model defaults together and resets prefab instances to inherited materials", () => {
    const prefab: SerializedComponent = { id: "mesh", classId: "MeshComponent", properties: { assetGuid: "model", materialGuid: null } };
    const { rows } = rowsFor(prefab, {
      modelMaterialSlots: () => [
        { index: 0, name: "Body", materialGuid: "body" },
        { index: 1, name: "Trim", materialGuid: "trim" },
      ],
    }, prefab);
    expect(rows.find((row) => row.id.endsWith("-materialGuid"))).toMatchObject({
      displayLabel: "Model Materials", value: MODEL_MATERIALS_PICKER_VALUE, defaultValue: MODEL_MATERIALS_PICKER_VALUE, openGuid: null,
    });
  });

  it("offers a MeshComponent's Occluder, Auto by default", () => {
    const { rows, update } = rowsFor({ id: "mesh", classId: "MeshComponent", properties: { meshKind: "box" } });
    const occluder = rows.find((row) => row.id.endsWith("-occluder"));
    expect(occluder).toMatchObject({ kind: "enum", label: "Occluder", value: "auto" });
    if (occluder?.kind === "enum") occluder.onChange("never");
    expect(update).toHaveBeenCalledWith("occluder", "never");
    expect(rowsFor({ id: "mesh", classId: "MeshComponent", properties: { occluder: "always" } }).rows.find((row) => row.id.endsWith("-occluder")))
      .toMatchObject({ value: "always" });
  });

  it("offers a MeshComponent's Affects Navigation, Auto by default, whatever the Physics World", () => {
    const { rows, update } = rowsFor({ id: "mesh", classId: "MeshComponent", properties: { meshKind: "box" } }, { physicsWorld: "3d" });
    const navigation = rows.find((row) => row.id.endsWith("-affectsNavigation"));
    if (navigation?.kind !== "enum") throw new Error("Missing Affects Navigation row");
    expect([navigation.label, navigation.value, ...navigation.options.map((option) => option.label)]).toEqual(["Affects Navigation", "auto", "Auto", "Always", "Never"]);
    navigation.onChange("never");
    expect(update).toHaveBeenCalledWith("affectsNavigation", "never");
    // Stored, it is the row's value and never a second, generic row.
    const stored = rowsFor({ id: "mesh", classId: "MeshComponent", properties: { affectsNavigation: "always" } }, { physicsWorld: "3d" }).rows
      .filter((row) => row.id.endsWith("-affectsNavigation"));
    expect(stored.map((row) => row.kind === "enum" && row.value)).toEqual(["always"]);
    // A Ground NavMesh bakes meshes in a 2D Physics World too.
    expect(rowsFor({ id: "mesh", classId: "MeshComponent", properties: { affectsNavigation: "always" } }, { physicsWorld: "2d" }).rows
      .find((row) => row.id.endsWith("-affectsNavigation"))).toMatchObject({ label: "Affects Navigation", value: "always" });
  });

  it("exposes MeshComponent.assetGuid as a Model asset pick", () => {
    const { rows, onPickAsset } = rowsFor({
      id: "mesh",
      classId: "MeshComponent",
      properties: { meshKind: "box", assetGuid: "mesh-1" },
    });
    const asset = rows.find((row) => row.id.endsWith("-assetGuid"));
    expect(asset).toMatchObject({
      kind: "asset",
      value: "mesh-1",
      displayLabel: "Rock",
      displayType: "Model",
      visual: { assetType: "Model" },
    });
    expect(rows.find((row) => row.id.endsWith("-meshKind"))).toBeUndefined();
    if (asset?.kind === "asset") asset.onPick();
    expect(onPickAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        property: "assetGuid",
        allowedTypes: ["Model"],
      }),
    );
  });

  it("exposes Mesh Kind only when MeshComponent has no Model asset", () => {
    const { rows } = rowsFor({
      id: "mesh",
      classId: "MeshComponent",
      properties: { meshKind: "sphere", assetGuid: null },
    });
    expect(rows.find((row) => row.id.endsWith("-meshKind"))).toMatchObject({
      kind: "enum",
      value: "sphere",
    });
  });

  it("exposes MeshComponent collision mode and hides layer rows when none or 2D", () => {
    const simple = rowsFor({
      id: "mesh",
      classId: "MeshComponent",
      properties: { meshKind: "box", assetGuid: null },
    });
    expect(simple.rows.find((row) => row.id.endsWith("-collisionMode"))).toMatchObject({
      kind: "enum",
      label: "Collision",
      value: "simple",
      options: [
        { value: "simple", label: "Use Simple Collision" },
        { value: "complex", label: "Use Complex Collision" },
        { value: "none", label: "No Collision" },
      ],
    });
    expect(simple.rows.find((row) => row.id.endsWith("-layer"))).toBeDefined();
    expect(simple.rows.find((row) => row.id.endsWith("-responses"))).toBeDefined();

    const none = rowsFor({
      id: "mesh",
      classId: "MeshComponent",
      properties: { meshKind: "box", collisionMode: "none" },
    });
    expect(none.rows.find((row) => row.id.endsWith("-layer"))).toBeUndefined();
    expect(none.rows.find((row) => row.id.endsWith("-responses"))).toBeUndefined();

    const twoD = rowsFor(
      {
        id: "mesh",
        classId: "MeshComponent",
        properties: { meshKind: "box" },
      },
      { physicsWorld: "2d" },
    );
    expect(twoD.rows.find((row) => row.id.endsWith("-collisionMode"))).toBeUndefined();
    expect(twoD.rows.find((row) => row.id.endsWith("-layer"))).toBeUndefined();
  });

  it("exposes 3D Text size, color, Alignment, and Font picker without a grid text row", () => {
    const text3d = rowsFor(
      {
        id: "label",
        classId: "Text3DComponent",
        properties: {
          text: "Hello",
          size: 2,
          color: [0.2, 0.4, 0.6],
          fontAssetGuid: "font-1",
          alignment: "center",
        },
      },
      {
        fontHasFacetype: (guid) => guid === "font-1",
      },
    );
    expect(text3d.rows.find((row) => row.id.endsWith("-text"))).toBeUndefined();
    expect(text3d.rows.find((row) => row.id.endsWith("-size"))).toMatchObject({
      kind: "slider",
      label: "Size",
      value: 2,
    });
    expect(text3d.rows.find((row) => row.id.endsWith("-alignment"))).toMatchObject({
      kind: "alignment",
      label: "Alignment",
      axis: "horizontal",
      variant: "text",
      value: "center",
      defaultValue: "left",
      options: [
        { value: "left", label: "Left", glyph: "start" },
        { value: "center", label: "Center", glyph: "center" },
        { value: "right", label: "Right", glyph: "end" },
      ],
    });
    expect(text3d.rows.find((row) => row.id.endsWith("-color"))).toMatchObject({
      kind: "color",
      label: "Color",
      value: [0.2, 0.4, 0.6],
    });
    const font = text3d.rows.find((row) => row.id.endsWith("-fontAssetGuid"));
    expect(font).toMatchObject({
      kind: "asset",
      label: "Font",
      value: "font-1",
      displayLabel: "Display",
      displayType: "Font",
    });
    if (font?.kind === "asset") font.onPick();
    expect(text3d.onPickAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        property: "fontAssetGuid",
        allowedTypes: ["Font"],
      }),
    );
    expect(text3d.rows.find((row) => row.id.endsWith("-typeface-note"))).toBeUndefined();

    const bundled = rowsFor({
      id: "label",
      classId: "Text3DComponent",
      properties: defaultPropertiesFor("Text3DComponent"),
    });
    expect(bundled.rows.find((row) => row.id.endsWith("-typeface-note"))).toMatchObject({
      kind: "text",
      label: "Typeface",
      value: "Built-in",
      disabled: true,
    });
    // Nothing to fix without a Font: the built-in typeface is the default.
    expect(bundled.rows.find((row) => row.id.endsWith("-typeface-note"))?.status).toBeUndefined();

    const missing = rowsFor(
      {
        id: "label",
        classId: "Text3DComponent",
        properties: {
          ...defaultPropertiesFor("Text3DComponent"),
          fontAssetGuid: "font-1",
        },
      },
      { fontHasFacetype: () => false },
    );
    expect(missing.rows.find((row) => row.id.endsWith("-typeface-note"))).toMatchObject({
      kind: "text",
      value: "Built-in",
      status: "This Font has no typeface data for 3D Text. Import its facetype.js JSON to use it.",
      disabled: true,
    });
  });

  it("shows unlit Sprites, Tilemaps and 3D Text not casting shadows until Cast Shadows is set", () => {
    const castRow = (classId: string, properties: Record<string, unknown>) =>
      rowsFor({ id: "visual", classId, properties }).rows.find((row) => row.id.endsWith("-castShadows"));
    for (const classId of ["SpriteComponent", "TilemapComponent", "Text3DComponent"]) {
      const defaults = defaultPropertiesFor(classId);
      expect(castRow(classId, defaults)).toMatchObject({ kind: "boolean", label: "Cast Shadows", value: false, defaultValue: false });
      expect(castRow(classId, { ...defaults, castShadows: true })).toMatchObject({ value: true, defaultValue: false });
    }
    // Lit meshes still cast by default.
    expect(castRow("MeshComponent", defaultPropertiesFor("MeshComponent"))).toMatchObject({ value: true });
  });

  it("uses Sprite and Tilemap pickers plus project sorting layers", () => {
    const sprite = rowsFor({
      id: "sprite",
      classId: "SpriteComponent",
      properties: { assetGuid: "sprite-1", sortingLayer: "Default", orderInLayer: 0 },
    });
    expect(
      sprite.rows.find((row) => row.id.endsWith("-assetGuid")),
    ).toMatchObject({
      kind: "asset",
      displayLabel: "Hero",
    });
    const layer = sprite.rows.find((row) => row.id.endsWith("-sortingLayer"));
    expect(layer).toMatchObject({ kind: "enum", value: "Default" });
    if (layer?.kind === "enum") {
      expect(layer.options.map((option) => option.value)).toEqual([
        "Background",
        "Default",
        "UI",
      ]);
    }

    const tilemap = rowsFor({
      id: "tiles",
      classId: "TilemapComponent",
      properties: { assetGuid: "tile-1", sortingLayer: "Background", orderInLayer: 1 },
    });
    const tileAsset = tilemap.rows.find((row) => row.id.endsWith("-assetGuid"));
    expect(tileAsset).toMatchObject({ kind: "asset", displayLabel: "Overworld" });
    if (tileAsset?.kind === "asset") tileAsset.onPick();
    expect(tilemap.onPickAsset).toHaveBeenCalledWith(
      expect.objectContaining({ allowedTypes: ["Tilemap"] }),
    );
  });

  it("picks AnimationGraph assets by guid field", () => {
    const graph = rowsFor({
      id: "anim",
      classId: "AnimationGraphComponent",
      properties: { graphGuid: "graph-1" },
    });
    const graphRow = graph.rows.find((row) => row.id.endsWith("-graphGuid"));
    expect(graphRow).toMatchObject({ kind: "asset", displayLabel: "Locomotion" });
    if (graphRow?.kind === "asset") graphRow.onPick();
    expect(graph.onPickAsset).toHaveBeenCalledWith(
      expect.objectContaining({ allowedTypes: ["AnimationGraph3D", "AnimationGraph2D"] }),
    );

    const tree = rowsFor({
      id: "ai",
      classId: "BehaviourTreeComponent",
      properties: { treeGuid: "tree-1", blackboardGuid: "bb-1" },
    });
    const treeRow = tree.rows.find((row) => row.id.endsWith("-treeGuid"));
    const boardRow = tree.rows.find((row) => row.id.endsWith("-blackboardGuid"));
    expect(treeRow).toMatchObject({ kind: "asset" });
    expect(boardRow).toMatchObject({ kind: "asset" });
    if (treeRow?.kind === "asset") treeRow.onPick();
    expect(tree.onPickAsset).toHaveBeenCalledWith(
      expect.objectContaining({ allowedTypes: ["BehaviourTree"] }),
    );

    const audio = rowsFor({
      id: "speaker",
      classId: "AudioComponent",
      properties: {
        audioAssetGuid: "sfx-1",
        playOnStart: true,
        loop: false,
        volume: 0.5,
      },
    });
    const audioAsset = audio.rows.find((row) => row.id.endsWith("-audioAssetGuid"));
    expect(audioAsset).toMatchObject({
      kind: "asset",
      displayLabel: "Jump",
    });
    if (audioAsset?.kind === "asset") audioAsset.onPick();
    expect(audio.onPickAsset).toHaveBeenCalledWith(
      expect.objectContaining({ allowedTypes: ["Audio"] }),
    );
    expect(audio.rows.find((row) => row.id.endsWith("-playOnStart"))).toMatchObject({
      kind: "boolean",
      value: true,
    });
    expect(audio.rows.find((row) => row.id.endsWith("-loop"))).toMatchObject({
      kind: "boolean",
      value: false,
    });
    expect(audio.rows.find((row) => row.id.endsWith("-volume"))).toMatchObject({
      kind: "number",
      value: 0.5,
    });

    const particles = rowsFor({
      id: "fx",
      classId: "ParticleComponent",
      properties: {
        particleSystemGuid: "fx-1",
        playOnStart: true,
        sortingLayer: "Default",
        orderInLayer: 2,
      },
    });
    const particleAsset = particles.rows.find((row) =>
      row.id.endsWith("-particleSystemGuid"),
    );
    expect(particleAsset).toMatchObject({
      kind: "asset",
      displayLabel: "Fire",
    });
    if (particleAsset?.kind === "asset") particleAsset.onPick();
    expect(particles.onPickAsset).toHaveBeenCalledWith(
      expect.objectContaining({ allowedTypes: ["ParticleSystem"] }),
    );
    expect(
      particles.rows.find((row) => row.id.endsWith("-playOnStart")),
    ).toMatchObject({
      kind: "boolean",
      value: true,
    });
    expect(
      particles.rows.find((row) => row.id.endsWith("-sortingLayer")),
    ).toMatchObject({
      kind: "enum",
      value: "Default",
    });

    const emptySpeaker = rowsFor({
      id: "speaker-empty",
      classId: "AudioComponent",
      properties: defaultPropertiesFor("AudioComponent"),
    });
    const emptyAsset = emptySpeaker.rows.find((row) =>
      row.id.endsWith("-audioAssetGuid"),
    );
    expect(emptyAsset).toMatchObject({
      kind: "asset",
      value: null,
      placeholder: "Pick Audio — Play on Start needs an asset",
    });

    const navMesh = rowsFor({
      id: "nav",
      classId: "NavMeshComponent",
      properties: {
        cellSize: 25,
        tiled: false,
        autoBakeOnSave: false,
      },
    });
    expect(navMesh.rows.find((row) => row.id.endsWith("-cellSize"))).toMatchObject({
      kind: "number",
      value: 25,
    });
    expect(navMesh.rows.find((row) => row.id.endsWith("-tiled"))).toMatchObject({
      kind: "enum",
      value: "solo",
    });
    expect(
      navMesh.rows.find((row) => row.id.endsWith("-autoBakeOnSave")),
    ).toMatchObject({ kind: "boolean", label: "Auto Bake on Save", value: false });
    expect(
      navMesh.rows.find((row) => row.id.endsWith("-bakeBoundsEnabled")),
    ).toMatchObject({ kind: "boolean", label: "Bake Bounds", value: false });
    expect(
      navMesh.rows.find((row) => row.id.endsWith("-bakeBoundsMin")),
    ).toMatchObject({ kind: "vector3" });
    expect(
      navMesh.rows.find((row) => row.id.endsWith("-bakeBoundsMax")),
    ).toMatchObject({ kind: "vector3" });
    // Walkable limits are centimetres; a fitting value shows no status.
    for (const [key, value] of [["walkableHeight", 200], ["walkableClimb", 40], ["walkableRadius", 50]] as const) {
      const row = navMesh.rows.find((entry) => entry.id.endsWith(`-${key}`));
      expect(row).toMatchObject({ kind: "number", value });
      expect(row?.status).toBeUndefined();
    }
    const cramped = rowsFor({
      id: "nav-cramped",
      classId: "NavMeshComponent",
      properties: { cellSize: 20, cellHeight: 20, walkableHeight: 50, walkableClimb: 15, walkableRadius: 10 },
    });
    expect(cramped.rows.find((row) => row.id.endsWith("-walkableHeight"))?.status).toBe(
      "Under 3 Cell Heights, so it bakes as 60.",
    );
    expect(cramped.rows.find((row) => row.id.endsWith("-walkableClimb"))?.status).toBe(
      "Under one Cell Height, so it bakes as 0.",
    );
    expect(cramped.rows.find((row) => row.id.endsWith("-walkableRadius"))?.status).toBe(
      "Under one Cell Size, so it bakes as 20.",
    );

    const agent = rowsFor({
      id: "agent",
      classId: "NavAgentComponent",
      properties: { radius: 0.5, height: 2, maxSpeed: 3.5 },
    });
    expect(agent.rows.find((row) => row.id.endsWith("-radius"))).toMatchObject({
      kind: "number",
      value: 0.5,
    });

    const blocker = rowsFor({
      id: "block",
      classId: "NavMeshBlockerComponent",
      properties: { dynamic: true, kind: "cylinder", area: "cost" },
    });
    expect(blocker.rows.find((row) => row.id.endsWith("-dynamic"))).toMatchObject({
      kind: "boolean",
      value: true,
    });
    expect(blocker.rows.find((row) => row.id.endsWith("-kind"))).toMatchObject({
      kind: "enum",
      value: "cylinder",
    });
    expect(blocker.rows.find((row) => row.id.endsWith("-area"))).toMatchObject({
      kind: "enum",
      value: "cost",
    });
    const costRow = blocker.rows.find((row) => row.id.endsWith("-cost"));
    expect(costRow).toMatchObject({
      kind: "number",
      label: "Cost",
      value: 10,
    });
    if (costRow?.kind === "number") {
      expect(costRow.min).toBeGreaterThan(1);
    }
    const unwalkable = rowsFor({
      id: "block-uw",
      classId: "NavMeshBlockerComponent",
      properties: { dynamic: false, kind: "box", area: "unwalkable" },
    });
    expect(unwalkable.rows.find((row) => row.id.endsWith("-cost"))).toBeUndefined();
    if (boardRow?.kind === "asset") boardRow.onPick();
    expect(tree.onPickAsset).toHaveBeenCalledWith(
      expect.objectContaining({ allowedTypes: ["Blackboard"] }),
    );
  });

  it("keeps RigidBody mass positive and hides motion tuning on a static body", () => {
    const properties = {
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 1,
    };
    const dynamic = rowsFor({
      id: "rb",
      classId: "RigidBodyComponent",
      properties: { motionType: "dynamic", ...properties },
    });
    const mass = dynamic.rows.find((row) => row.id.endsWith("-mass"));
    if (mass?.kind !== "number") throw new Error("Missing mass row");
    mass.onChange(-5);
    expect(dynamic.update).toHaveBeenLastCalledWith("mass", 0.001);

    const staticBody = rowsFor({
      id: "rb",
      classId: "RigidBodyComponent",
      properties: { motionType: "static", ...properties },
    });
    expect(staticBody.rows.map((row) => row.label)).toEqual(["Motion Type"]);
  });

  it("shows a Dynamic body's Lock Position and Lock Rotation as axis toggles (2D: X and Y, and one Lock Rotation)", () => {
    const rigid = (properties: Record<string, unknown>) => ({ id: "rb", classId: "RigidBodyComponent", properties: { motionType: "dynamic", ...properties } });
    const threeD = rowsFor(rigid({ lockPositionY: true }), { physicsWorld: "3d" });
    const position = threeD.rows.find((row) => row.label === "Lock Position");
    const rotation = threeD.rows.find((row) => row.label === "Lock Rotation");
    if (position?.kind !== "flags" || rotation?.kind !== "flags") throw new Error("Missing lock rows");
    expect([position.value, position.labels, rotation.value, rotation.labels]).toEqual([0b010, ["X", "Y", "Z"], 0, ["X", "Y", "Z"]]);
    position.onChange(0b011);
    expect(threeD.update.mock.calls).toEqual([["lockPositionX", true, undefined]]);
    rotation.onChange(0b100);
    expect(threeD.update).toHaveBeenLastCalledWith("lockRotationZ", true, undefined);

    // Reset unlocks every axis in one edit: a second write would start from the same rendered values and undo the first.
    const locked = rowsFor(rigid({ lockPositionX: true, lockPositionY: true, lockPositionZ: true }), { physicsWorld: "3d" });
    const reset = locked.rows.find((row) => row.label === "Lock Position");
    if (reset?.kind !== "flags") throw new Error("Missing lock row");
    reset.onChange(reset.defaultValue!);
    expect(locked.update.mock.calls).toEqual([["lockPositionX", false, { lockPositionY: false, lockPositionZ: false }]]);

    const twoD = rowsFor(rigid({ lockRotationZ: true }), { physicsWorld: "2d" });
    const position2d = twoD.rows.find((row) => row.label === "Lock Position");
    const rotation2d = twoD.rows.find((row) => row.label === "Lock Rotation");
    if (position2d?.kind !== "flags" || rotation2d?.kind !== "boolean") throw new Error("Missing 2D lock rows");
    expect([position2d.labels, rotation2d.value]).toEqual([["X", "Y"], true]);
    // Static and Kinematic bodies do not move under forces, so they show no locks.
    for (const motionType of ["static", "kinematic"]) {
      expect(rowsFor(rigid({ motionType }), { physicsWorld: "3d" }).rows.some((row) => row.label.startsWith("Lock"))).toBe(false);
    }
  });

  it("stores collider half extents unsigned and above zero", () => {
    const { rows, update } = rowsFor(
      {
        id: "col",
        classId: "ColliderComponent",
        properties: { shape: { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } } },
      },
      { physicsWorld: "2d" },
    );
    const extents = rows.find((row) => row.id.endsWith("-shape-half-extents"));
    if (extents?.kind !== "vector3") throw new Error("Missing half extents row");
    extents.onChange([-2, 0, 0]);
    expect(update).toHaveBeenLastCalledWith("shape", {
      kind: "box2d",
      halfExtents: { x: 2, y: 0.001 },
    });
  });

  it.each([
    ["2d", { kind: "capsule", radius: 30, halfHeight: 60 }, "capsule", "circle"],
    ["3d", { kind: "capsule2d", radius: 30, halfHeight: 60 }, "capsule2d", "sphere"],
  ] as const)("shows a Collider made for the other world in a %s one, and lets its shape be changed", (physicsWorld, shape, kind, next) => {
    const { rows, update } = rowsFor({ id: "col", classId: "ColliderComponent", properties: { shape } }, { physicsWorld });
    const row = rows.find((entry) => entry.label === "Shape Kind");
    if (row?.kind !== "enum") throw new Error("expected Shape Kind");
    expect(row.value).toBe(kind);
    expect(row.options.map((option) => option.value)).toEqual(expect.arrayContaining([kind, next]));
    expect(rows.find((entry) => entry.label === "Radius")).toMatchObject({ value: 30 });
    row.onChange(next);
    expect(update).toHaveBeenCalledWith("shape", expect.objectContaining({ kind: next }));
  });

  it("offers Sprite Collision in 2D, flags a missing Sprite, and shows Blocks for every other 2D shape", () => {
    const sprite = (assetGuid: string) => ({ id: "sprite", classId: "SpriteComponent", properties: { assetGuid } });
    const rowsOf = (shape: Record<string, unknown>, siblings: SerializedComponent[]) => {
      const collider = { id: "col", classId: "ColliderComponent", properties: { shape, collisionPreset: "custom" } };
      return rowsFor(collider, { physicsWorld: "2d", actorComponents: () => [collider, ...siblings] });
    };
    const box = rowsOf({ kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } }, [sprite("sprite-1")]);
    const kind = box.rows.find((row) => row.id.endsWith("-shape-kind"));
    if (kind?.kind !== "enum") throw new Error("Missing shape kind row");
    expect(kind.options).toContainEqual({ value: "sprite", label: "Sprite Collision" });
    // A Box 2D keeps its own size beside a Sprite.
    expect(box.rows.find((row) => row.id.endsWith("-shape-half-extents"))?.disabled).toBeFalsy();
    const blocks = box.rows.find((row) => row.id.endsWith("-blocks"));
    if (blocks?.kind !== "enum") throw new Error("Missing Blocks row");
    expect(blocks.value).toBe("physicsAndLight");
    expect(blocks.options.map((option) => option.label)).toEqual(["Physics and Light", "Physics Only", "Light Only"]);
    blocks.onChange("light");
    expect(box.update).toHaveBeenLastCalledWith("blocks", "light");
    kind.onChange("sprite");
    expect(box.update).toHaveBeenLastCalledWith("shape", { kind: "sprite" });

    const navigation = box.rows.find((row) => row.id.endsWith("-affectsNavigation"));
    if (navigation?.kind !== "enum") throw new Error("Missing Affects Navigation row");
    expect([navigation.value, ...navigation.options.map((option) => option.label)]).toEqual(["auto", "Auto", "Always", "Never"]);
    navigation.onChange("never");
    expect(box.update).toHaveBeenLastCalledWith("affectsNavigation", "never");
    // A 3D Collider has no Blocks, and its Affects Navigation reads Auto until set and says what Auto bakes.
    const box3d = rowsFor({ id: "col", classId: "ColliderComponent", properties: { shape: { kind: "box" } } }, { physicsWorld: "3d" });
    expect(box3d.rows.some((row) => row.id.endsWith("-blocks"))).toBe(false);
    const navigation3d = box3d.rows.find((row) => row.id.endsWith("-affectsNavigation"));
    if (navigation3d?.kind !== "enum") throw new Error("Missing 3D Affects Navigation row");
    expect([navigation3d.value, ...navigation3d.options.map((option) => option.value)]).toEqual(["auto", "auto", "always", "never"]);
    expect(navigation3d.description).toMatch(/a Ground NavMesh takes only Mesh geometry/);
    navigation3d.onChange("always");
    expect(box3d.update).toHaveBeenLastCalledWith("affectsNavigation", "always");

    // Sprite Collision's shapes carry their own Blocks, and it needs a Sprite with an asset.
    const spriteShape = rowsOf({ kind: "sprite" }, [sprite("sprite-1")]);
    expect(spriteShape.rows.some((row) => row.id.endsWith("-blocks"))).toBe(false);
    expect(spriteShape.rows.find((row) => row.id.endsWith("-shape-kind"))?.error).toBeUndefined();
    expect(rowsOf({ kind: "sprite" }, [sprite("")]).rows.find((row) => row.id.endsWith("-shape-kind"))?.error).toMatch(/Sprite/);
  });

  it("exposes RigidBody motionType as an enum and Light color as a color row", () => {
    const body = rowsFor({
      id: "rb",
      classId: "RigidBodyComponent",
      properties: {
        motionType: "dynamic",
        mass: 1,
        linearDamping: 0,
        angularDamping: 0,
        gravityScale: 1,
      },
    });
    const motion = body.rows.find((row) => row.id.endsWith("-motionType"));
    expect(motion).toMatchObject({ kind: "enum", value: "dynamic" });
    if (motion?.kind === "enum") {
      expect(motion.options.map((option) => option.value)).toEqual([
        "static",
        "kinematic",
        "dynamic",
      ]);
    }

    const light = rowsFor({
      id: "light",
      classId: "LightComponent",
      properties: { intensity: 1, color: [1, 0, 0], shadowPriority: 2 },
    });
    expect(light.rows.filter((row) => row.id.endsWith("-shadowPriority"))).toEqual([
      expect.objectContaining({ kind: "number", label: "Shadow Priority", value: 2 }),
    ]);
    expect(light.rows.find((row) => row.id.endsWith("-color"))).toMatchObject({
      kind: "color",
      value: [1, 0, 0],
    });
    expect(light.rows.find((row) => row.id.endsWith("-intensity"))).toMatchObject({
      kind: "slider",
      value: 1,
      min: 0,
      max: 16,
      step: 0.05,
    });
    // A point or spot lamp falls off with the square of the distance, so its field goes far past the track; the
    // sun does not fall off and keeps the track's end as its limit.
    const intensityOf = (lightKind: string) => rowsFor({
      id: "light", classId: "LightComponent", properties: { lightKind, intensity: 1 },
    }).rows.find((row) => row.id.endsWith("-intensity"));
    for (const lightKind of ["point", "spot"]) {
      expect(intensityOf(lightKind)).toMatchObject({ kind: "slider", max: 16, fieldMax: 100000 });
    }
    expect(intensityOf("directional")).toMatchObject({ kind: "slider", max: 16 });
    expect(intensityOf("directional")).not.toHaveProperty("fieldMax", expect.anything());
    // An unset Range reads the engine default, 10 m; one of 0 would light at that default, so the field stops at 1.
    expect(light.rows.find((row) => row.id.endsWith("-range"))).toMatchObject({
      kind: "number",
      value: 1000,
      min: 1,
    });
    expect(light.rows.find((row) => row.id.endsWith("-lightKind"))).toMatchObject({
      kind: "enum",
      value: "point",
    });
    expect(light.rows.find((row) => row.id.endsWith("-outerAngle"))).toBeUndefined();
    expect(light.rows.find((row) => row.id.endsWith("-enabled"))).toMatchObject({
      kind: "boolean",
      value: true,
    });
    expect(light.rows.find((row) => row.id.endsWith("-castShadows"))).toMatchObject({
      kind: "boolean",
      value: false,
    });

    const skybox = rowsFor(
      {
        id: "sky",
        classId: "SkyboxComponent",
        properties: {
          sky: "cubemap",
          size: 1000,
          faces: {
            px: "tex-right",
            py: null,
            pz: null,
            nx: null,
            ny: null,
            nz: null,
          },
        },
      },
      {
        assetLabel: (guid) => (guid === "tex-right" ? "Right" : undefined),
        assetType: (guid) => (guid === "tex-right" ? "Texture" : undefined),
      },
    );
    expect(skybox.rows.find((row) => row.id.endsWith("-size"))).toMatchObject({
      kind: "slider",
      label: "Size",
      value: 1000,
    });
    expect(skybox.rows.filter((row) => ["Haze", "Clouds", "Ground Color"].includes(row.label))).toEqual([]);
    // An Atmosphere has no pictures and surrounds the camera: neither they nor a size apply.
    const atmosphere = rowsFor({ id: "sky", classId: "SkyboxComponent", properties: { haze: 2 } });
    expect(atmosphere.rows.map((row) => row.label)).toEqual(["Sky", "Haze", "Clouds", "Ground Color"]);
    expect(atmosphere.rows.find((row) => row.label === "Haze")).toMatchObject({ kind: "slider", value: 2 });
    const px = skybox.rows.find((row) => row.id.endsWith("-faces.px"));
    expect(px).toMatchObject({
      kind: "asset",
      label: "Positive X",
      value: "tex-right",
      displayLabel: "Right",
      displayType: "Texture",
    });
    expect(skybox.rows.find((row) => row.id.endsWith("-faces.py"))).toMatchObject({
      kind: "asset",
      label: "Positive Y",
      value: null,
    });
    expect(skybox.rows.find((row) => row.id.endsWith("-faces.pz"))).toMatchObject({
      kind: "asset",
      label: "Positive Z",
    });
    expect(skybox.rows.find((row) => row.id.endsWith("-faces.nx"))).toMatchObject({
      kind: "asset",
      label: "Negative X",
    });
    expect(skybox.rows.find((row) => row.id.endsWith("-faces.ny"))).toMatchObject({
      kind: "asset",
      label: "Negative Y",
    });
    expect(skybox.rows.find((row) => row.id.endsWith("-faces.nz"))).toMatchObject({
      kind: "asset",
      label: "Negative Z",
    });
    expect(skybox.rows.find((row) => row.id.endsWith("-faces"))).toBeUndefined();
    if (px?.kind === "asset") px.onPick();
    expect(skybox.onPickAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        property: "faces.px",
        allowedTypes: ["Texture"],
      }),
    );
    const gravity = body.rows.find((row) => row.id.endsWith("-gravityScale"));
    expect(gravity).toMatchObject({ kind: "slider", value: 1, min: 0, max: 10 });
  });

  it("shows world lengths and speeds as bare numbers, with no unit, in 3D and 2D", () => {
    const unitOf = (rows: PropertyRow[], label: string) => rows.find((row) => row.label === label)?.unit;
    const collider = { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 50 } } };
    expect(unitOf(rowsFor(collider, { physicsWorld: "3d" }).rows, "Radius")).toBeUndefined();
    expect(unitOf(rowsFor({ ...collider, properties: { shape: { kind: "circle", radius: 50 } } }, { physicsWorld: "2d" }).rows, "Radius")).toBeUndefined();
    const movement = { id: "move", classId: "MovementComponent", properties: {} };
    expect(unitOf(rowsFor(movement, { physicsWorld: "3d" }).rows, "Max Speed")).toBeUndefined();
    expect(unitOf(rowsFor(movement, { physicsWorld: "3d" }).rows, "Height")).toBeUndefined();
    expect(unitOf(rowsFor(movement, { physicsWorld: "2d" }).rows, "Max Speed")).toBeUndefined();
    const camera = rowsFor({ id: "cam", classId: "CameraComponent", properties: {} }, { physicsWorld: "3d" }).rows;
    expect([unitOf(camera, "Near Clip"), unitOf(camera, "Far Clip")]).toEqual([undefined, undefined]);
    const light = rowsFor({ id: "lamp", classId: "LightComponent", properties: { lightKind: "point" } }, { physicsWorld: "3d" }).rows;
    expect(unitOf(light, "Range")).toBeUndefined();
    // An unset Nav Agent reads the navigation defaults (50 cm, 3.5 m/s), not metre-sized fallbacks.
    const agent = rowsFor({ id: "agent", classId: "NavAgentComponent", properties: {} }, { physicsWorld: "3d" }).rows;
    expect(agent.find((row) => row.label === "Radius")).toMatchObject({ value: 50 });
    expect(agent.find((row) => row.label === "Radius")?.unit).toBeUndefined();
    expect(agent.find((row) => row.label === "Max Speed")).toMatchObject({ value: 350 });
  });

  it("drags navigation lengths and speeds by the centimetre, cells by the millimetre, and leaves counts and angles alone", () => {
    const dragged = (classId: string) => Object.fromEntries(
      rowsFor({ id: "nav", classId, properties: { ...defaultPropertiesFor(classId, "3d") } }, { physicsWorld: "3d" }).rows
        .flatMap((row) => (row.kind === "number" || row.kind === "vector3") && row.sensitivity !== undefined ? [[row.label, row.sensitivity]] : []),
    );
    expect(dragged("NavAgentComponent")).toEqual({ Radius: 1, Height: 1, "Max Speed": 1, "Max Acceleration": 1 });
    expect(dragged("NavMeshComponent")).toEqual({
      "Cell Size": 0.1, "Cell Height": 0.1, "Walkable Height": 1, "Walkable Climb": 1, "Walkable Radius": 1, "Bake Bounds Min": 1, "Bake Bounds Max": 1,
    });
  });

  it("flattens collider shape kind and numeric extents instead of object text", () => {
    const { rows, update } = rowsFor(
      {
        id: "col",
        classId: "ColliderComponent",
        properties: {
          shape: { kind: "box", halfExtents: { x: 0.5, y: 0.25, z: 0.5 } },
          friction: 0.5,
          restitution: 0,
          isTrigger: false,
          layer: 1,
          mask: 1,
          collisionPreset: "custom",
        },
      },
      { collisionLayers: ["Default", "Enemy"] },
    );
    expect(rows.some((row) => row.kind === "text" && row.label === "shape")).toBe(
      false,
    );
    const kind = rows.find((row) => row.id.endsWith("-shape-kind"));
    expect(kind).toMatchObject({ kind: "enum", value: "box" });
    if (kind?.kind === "enum") {
      expect(kind.options.map((option) => option.value)).toEqual([
        "box",
        "sphere",
        "capsule",
        "cylinder",
      ]);
      kind.onChange("sphere");
    }
    expect(update).toHaveBeenCalledWith(
      "shape",
      expect.objectContaining({ kind: "sphere", radius: expect.any(Number) }),
    );
    expect(rows.find((row) => row.id.endsWith("-shape-half-extents"))).toMatchObject({
      kind: "vector3",
      value: [0.5, 0.25, 0.5],
    });
    expect(rows.find((row) => row.id.endsWith("-friction"))).toMatchObject({
      kind: "slider",
      value: 0.5,
      min: 0,
      max: 1,
    });
    expect(rows.find((row) => row.id.endsWith("-layer"))).toMatchObject({
      kind: "enum",
      label: "Layer",
      value: "Default",
    });
    const layer = rows.find((row) => row.id.endsWith("-layer"));
    if (layer?.kind === "enum") {
      expect(layer.options.map((option) => option.value)).toEqual([
        "Default",
        "Enemy",
      ]);
      layer.onChange("Enemy");
    }
    expect(update).toHaveBeenCalledWith("layer", 2);
    // Custom: the collider's own Layer and Collision Responses, editable.
    expect(rows.find((row) => row.id.endsWith("-collisionPreset"))).toMatchObject({
      kind: "enum",
      label: "Collision Preset",
      value: "custom",
    });
    expect(rows.find((row) => row.id.endsWith("-responses"))).toMatchObject({
      kind: "collision-responses",
      label: "Collision Responses",
      value: { mask: 1, overlapMask: 0 },
      labels: ["Default", "Enemy"],
      disabled: false,
    });
    expect(rows.find((row) => row.id.endsWith("-isTrigger"))).toMatchObject({
      kind: "boolean",
      label: "Is Trigger",
      value: false,
    });
    expect(rows.find((row) => row.id.endsWith("-renderInGame"))).toMatchObject({
      kind: "boolean",
      label: "Render in Game",
      value: false,
    });
  });

  it("shows a Collision Preset's Layer and Collision Responses read only and starts Custom from them", () => {
    const { rows, update } = rowsFor(
      { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 0.5 }, layer: 1, mask: 0b11, collisionPreset: "enemy" } },
      { collisionLayers: ["Default", "Enemy"], collisionPresets: [{ id: "enemy", name: "Enemy", layer: 2, mask: 0xfffffffd, overlapMask: 2 }] },
    );
    expect(rows.find((row) => row.id.endsWith("-layer"))).toMatchObject({ kind: "enum", value: "Enemy", disabled: true });
    expect(rows.find((row) => row.id.endsWith("-responses"))).toMatchObject({ value: { mask: 0xfffffffd, overlapMask: 2 }, disabled: true });
    const preset = rows.find((row) => row.id.endsWith("-collisionPreset"));
    if (preset?.kind !== "enum") throw new Error("Missing Collision Preset row");
    expect(preset.options.map((option) => option.label)).toEqual(["Enemy", "Custom"]);
    preset.onChange("custom");
    expect(update).toHaveBeenCalledWith("collisionPreset", "custom", { layer: 2, mask: 0xfffffffd, overlapMask: 2 });
  });

  it.each([
    { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 0.5 } } },
    { id: "mesh", classId: "MeshComponent", properties: { meshKind: "box", collisionMode: "simple" } },
  ])("shows $classId Collision Preset and its filter values once", (component) => {
    const { rows } = rowsFor(
      { ...component, properties: { ...component.properties, layer: 1, mask: 1, overlapMask: 0, collisionPreset: "custom" } },
      { collisionLayers: ["Default"], physicsWorld: "3d" },
    );
    const ids = rows.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(rows.filter((row) => /-(collisionPreset|layer|mask|overlapMask)$/.test(row.id)).map((row) => row.kind)).toEqual(["enum", "enum"]);
  });

  it.each([
    [0, "None"],
    [0b11, "Default, Enemy"],
    [0b100, "Layer 3"],
  ])("labels stored collision layer mask %i as %s instead of the first layer", (layer, label) => {
    const { rows } = rowsFor(
      { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 0.5 }, layer, collisionPreset: "custom" } },
      { collisionLayers: ["Default", "Enemy"] },
    );
    const row = rows.find((entry) => entry.id.endsWith("-layer"));
    expect(row).toMatchObject({ kind: "enum", value: label });
    if (row?.kind === "enum") {
      expect(row.options.map((option) => option.value)).toEqual(["Default", "Enemy", label]);
    }
  });

  it("keeps an unfinished primitive editable without admitting it to physics", () => {
    const result = rowsFor({ id: "col", classId: "ColliderComponent", properties: {
      shape: { kind: "sphere", radius: 0 },
    } });
    expect(result.rows.find((row) => row.id.endsWith("-shape-radius"))).toMatchObject({
      kind: "number", value: 0,
    });
  });

  it("skips polygon and mesh point-cloud JSON for collider shapes", () => {
    const mesh = rowsFor({
      id: "col",
      classId: "ColliderComponent",
      properties: {
        shape: { kind: "mesh", vertices: [{ x: 0, y: 0, z: 0 }], indices: [0] },
        friction: 0.5,
        restitution: 0,
        isTrigger: false,
        layer: 1,
        mask: 1,
      },
    });
    expect(mesh.rows.find((row) => row.id.endsWith("-shape-kind"))).toMatchObject({
      kind: "enum",
      value: "mesh",
    });
    expect(mesh.rows.some((row) => row.kind === "text")).toBe(false);

    const polygon = rowsFor(
      {
        id: "col",
        classId: "ColliderComponent",
        properties: {
          shape: { kind: "polygon", points: [{ x: 0, y: 0 }] },
          friction: 0.5,
          restitution: 0,
          isTrigger: false,
          layer: 1,
          mask: 1,
        },
      },
      { physicsWorld: "2d" },
    );
    const kind = polygon.rows.find((row) => row.id.endsWith("-shape-kind"));
    expect(kind).toMatchObject({ kind: "enum", value: "polygon" });
    if (kind?.kind === "enum") {
      expect(kind.options).toContainEqual({ value: "box2d", label: "Box 2D" });
      expect(kind.options).toContainEqual({ value: "capsule2d", label: "Capsule 2D" });
      expect(kind.options.map((option) => option.value)).toContain("circle");
    }
  });
});

describe("gameInstanceClassEntries", () => {
  it("lists GameInstance and project classes in that lineage", () => {
    const entries = gameInstanceClassEntries([
      {
        header: { type: "Class", name: "MyGame", parentClass: "GameInstance" },
      },
      { header: { type: "Class", name: "Hero", parentClass: "Actor" } },
      { header: { type: "Model", name: "Rock" } },
    ]);
    expect(entries.map((entry) => entry.id)).toEqual(["GameInstance", "MyGame"]);
  });

  it("omits the default Actor class asset from the Game Instance picker", () => {
    const entries = gameInstanceClassEntries([
      {
        path: "assets/main.class.hasset",
        header: { type: "Class", name: "main.class", parentClass: "Actor" },
      },
    ]);
    expect(entries.map((entry) => entry.id)).toEqual(["GameInstance"]);
  });
});

describe("subclassClassEntries", () => {
  it("lists the constraint class and subclasses for a classRef pin", () => {
    const actorEntries = subclassClassEntries("Actor", [
      { header: { type: "Class", name: "Hero", parentClass: "Actor" } },
      {
        header: { type: "Class", name: "MyGame", parentClass: "GameInstance" },
      },
    ]);
    expect(actorEntries.map((entry) => entry.id)).toContain("Actor");
    expect(actorEntries.map((entry) => entry.id)).toContain("Hero");
    expect(actorEntries.map((entry) => entry.id)).not.toContain("MyGame");
    const componentEntries = subclassClassEntries("ActorComponent", []);
    expect(componentEntries.map((entry) => entry.id)).toContain("ActorComponent");
    expect(componentEntries.map((entry) => entry.id)).toContain("MeshComponent");
    expect(componentEntries.map((entry) => entry.id)).not.toContain("Actor");
  });

  it("names components as Add Component does and every other class as the editor does, each with its id where that is another text", () => {
    const entry = (base: string, id: string) => subclassClassEntries(base, [
      { header: { type: "Class", name: "2DTextFx", parentClass: "ActorComponent" } },
    ]).find((candidate) => candidate.id === id);
    expect(entry("ActorComponent", "2DTextComponent")).toMatchObject({ name: "2D Text", classId: "2DTextComponent", idLine: true });
    expect(entry("Actor", "2DTextActor")).toMatchObject({ name: "2D Text Actor", classId: "2DTextActor" });
    expect(entry("Actor", "SceneLayerActor")).toMatchObject({ name: "Scene Layer Actor", classId: "SceneLayerActor" });
    expect(entry("Actor", "Actor")).toEqual({ id: "Actor", name: "Actor", group: "Engine", ancestry: ["Actor", "Object"] });
    // The project's own Classes keep the name they were given.
    expect(entry("ActorComponent", "2DTextFx")).toEqual({ id: "2DTextFx", name: "2DTextFx", group: "Project", ancestry: ["2DTextFx", "ActorComponent", "Object"] });
  });

  it("names a project Class as its tile does, also as the base of the list, with the file that tells Classes of one name apart", () => {
    const file = (path: string, name: string, parentClass: string) => ({ path: `assets/${path}.class.hasset`, header: { type: "Class", name, parentClass } });
    const assets = [file("Level_c477a4", "日本 Level", "Actor"), file("Enemy", "Enemy", "Level_c477a4"), file("Forest/Enemy_2", "Enemy", "Level_c477a4")];
    expect(subclassClassEntries("Level_c477a4", assets).map(({ id, name, classId, path, group }) => [id, name, classId, path, group])).toEqual([
      ["Level_c477a4", "日本 Level", "Level_c477a4", "Content/Level_c477a4.class.hasset", "Project"],
      ["Enemy", "Enemy", undefined, "Content/Enemy.class.hasset", "Project"],
      ["Enemy_2", "Enemy", "Enemy_2", "Content/Forest/Enemy_2.class.hasset", "Project"],
    ]);
    expect(gameInstanceClassEntries([file("My_Game", "My Game", "GameInstance")]).map(({ name, classId }) => [name, classId]))
      .toEqual([["Game Instance", "GameInstance"], ["My Game", "My_Game"]]);
  });

  it("lists the project's Classes before the default actor classes, which stay pickable", () => {
    const ids = subclassClassEntries("Actor", [
      { header: { type: "Class", name: "Badge", parentClass: "SceneLayerActor" } },
      { header: { type: "Class", name: "main", parentClass: "Actor" } },
    ]).map((entry) => entry.id);
    // The base and the long-standing engine bases first, then the project's own, then the default actors.
    expect(ids.slice(0, 5)).toEqual(["Actor", "SceneLayerActor", "SceneLayerActorSwitcher", "Badge", "main"]);
    expect(ids.slice(5).every((id) => isDefaultActorClassId(id))).toBe(true);
    expect(ids).toEqual(expect.arrayContaining(["2DTextActor", "RenderTargetCapture", "SceneStreamingActor"]));
    expect(ids.indexOf("2DTextActor")).toBeGreaterThan(ids.indexOf("main"));
  });

  it("lists only plain Object classes for Create Object", () => {
    const ids = subclassClassEntries("Object", [
      { header: { type: "Class", name: "Counter", parentClass: "Object" } },
      { header: { type: "Class", name: "FancyCounter", parentClass: "Counter" } },
      { header: { type: "Class", name: "Hero", parentClass: "Actor" } },
      { header: { type: "Class", name: "Inventory", parentClass: "GameSubsystem" } },
    ], { creatableOnly: true }).map((entry) => entry.id);
    expect(ids).toEqual(["Object", "Counter", "FancyCounter"]);
  });

  it("hides editor graph classes from a runtime class picker", () => {
    const entries = subclassClassEntries("Object", [
      { header: { type: "Class", name: "Hero", parentClass: "Actor" } },
      { header: { type: "Class", name: "LevelTools", parentClass: "EditorUtilityObject" } },
      {
        header: {
          type: "Class",
          name: "EditorMath",
          parentClass: "EditorFunctionLibrary",
        },
      },
      { header: { type: "Class", name: "MathLib", parentClass: "FunctionLibrary" } },
    ]);
    const ids = entries.map((entry) => entry.id);
    expect(ids).toContain("Hero");
    expect(ids).toContain("FunctionLibrary");
    expect(ids).toContain("MathLib");
    expect(ids).not.toContain("EditorUtilityObject");
    expect(ids).not.toContain("LevelTools");
    expect(ids).not.toContain("EditorFunctionLibrary");
    expect(ids).not.toContain("EditorMath");
  });

  it("includes editor graph classes when the host is an editor graph", () => {
    const entries = subclassClassEntries(
      "Object",
      [
        {
          header: {
            type: "Class",
            name: "LevelTools",
            parentClass: "EditorUtilityObject",
          },
        },
        {
          header: {
            type: "Class",
            name: "EditorMath",
            parentClass: "EditorFunctionLibrary",
          },
        },
      ],
      { editorGraph: true },
    );
    const ids = entries.map((entry) => entry.id);
    expect(ids).toContain("EditorUtilityObject");
    expect(ids).toContain("LevelTools");
    expect(ids).toContain("EditorFunctionLibrary");
    expect(ids).toContain("EditorMath");
  });

  it("offers subsystem classes with their ancestry but never the hidden Subsystem base", () => {
    const assets = [
      {
        path: "assets/Inventory.class.hasset",
        header: { type: "Class", name: "Inventory", parentClass: "GameSubsystem" },
      },
    ];
    const ids = subclassClassEntries("Object", assets).map((entry) => entry.id);
    expect(ids).toEqual(expect.arrayContaining(["GameSubsystem", "SceneSubsystem", "Inventory"]));
    expect(ids).not.toContain("Subsystem");
    // The fallback pin type of an unset Get Subsystem node constrains to Subsystem.
    expect(subclassClassEntries("Subsystem", assets).map((entry) => entry.id)).toEqual([
      "GameSubsystem",
      "SceneSubsystem",
      "Inventory",
    ]);
    expect(
      subclassClassEntries("Object", assets).find((entry) => entry.id === "Inventory")?.ancestry,
    ).toEqual(["Inventory", "GameSubsystem", "Subsystem", "Object"]);
    expect(gameInstanceClassEntries(assets).map((entry) => entry.id)).toEqual(["GameInstance"]);
  });

  it("uses the compile class id of a Class asset's file, under the asset's name", () => {
    const entries = subclassClassEntries("Object", [{ path: "assets/main.class.hasset", header: { type: "Class", name: "Main", parentClass: "Actor" } }]);
    expect(entries.find((entry) => entry.id === "main")).toMatchObject({ name: "Main", classId: "main", group: "Project" });
    expect(entries.map((entry) => entry.id)).not.toContain("Main");
  });
});

describe("Reset of a component that follows a Class's", () => {
  const template = (classId: string, properties: Record<string, unknown>): SerializedComponent => ({ id: "prefab", classId, properties, parentId: null });
  /** Reset targets by row id, of a component as placed (`properties`) from a Class that has `shared`. */
  const resets = (classId: string, properties: Record<string, unknown>, shared: Record<string, unknown>) =>
    Object.fromEntries(rowsFor({ id: "c", classId, properties }, {}, template(classId, shared)).rows
      .map((row) => [row.id.slice("actor-1-c-".length), (row as { defaultValue?: unknown }).defaultValue]));

  it("uses prefab property values as Details reset targets", () => {
    expect(resets("MeshComponent", { meshKind: "sphere", assetGuid: null }, { meshKind: "cylinder", assetGuid: null })).toMatchObject({ meshKind: "cylinder" });
  });

  it("targets the Class's value on rows that edit part of a property, or show it in another form", () => {
    const box = defaultPropertiesFor("ColliderComponent");
    expect(resets("ColliderComponent", box, { ...box, shape: { kind: "box", halfExtents: { x: 1, y: 2, z: 3 } } })["shape-half-extents"]).toEqual([1, 2, 3]);
    expect(resets("ColliderComponent", box, { ...box, shape: { kind: "sphere", radius: 7 } })["shape-kind"]).toBe("sphere");
    const slider = defaultPropertiesFor("2DSliderComponent");
    expect(resets("2DSliderComponent", slider, { ...slider, layoutContainer: { clipping: "clip" } }).clipping).toBe("clip");
    const input = defaultPropertiesFor("2DTextInputComponent");
    const [red, green, blue] = resets("2DTextInputComponent", input, { ...input, textColor: "#336699" }).textColor as number[];
    expect([red, green, blue].map((channel) => Math.round(channel! * 255))).toEqual([0x33, 0x66, 0x99]);
  });

  /** The component after Reset on the row `id`, as the Inspector stores it, and the fields it still keeps as its own. */
  const reset = (classId: string, id: string, properties: Record<string, unknown>, shared: Record<string, unknown>, context: Partial<ComponentPropertyContext> = {}) => {
    const parentId = context.actorComponents?.("actor-1").find((entry) => entry.id === "c")?.parentId ?? null;
    const shape = { ...template(classId, shared), parentId };
    let component: SerializedComponent = { id: "c", classId, properties: { ...shared, ...properties }, parentId };
    const { rows, update } = rowsFor(component, context, shape);
    update.mockImplementation((property: string, value: unknown, alsoSet?: Record<string, unknown>) => {
      component = patchInspectorComponentField(component, property, value, alsoSet);
    });
    const row = rows.find((entry) => entry.id === `actor-1-c-${id}`) as { value: unknown; defaultValue?: unknown; onChange: (value: unknown) => void } | undefined;
    if (!row || row.defaultValue === undefined || jsonEqual(row.value, row.defaultValue)) throw new Error(`${id} offers no Reset`);
    row.onChange(row.defaultValue);
    return { properties: component.properties, own: [...overriddenComponentFields(component, shape)] };
  };

  it("goes back to following the Class on Reset, also where the Class stores nothing", () => {
    expect(reset("MeshComponent", "castShadows", { castShadows: false }, {}).own).toEqual([]);
    expect(reset("MeshComponent", "castShadows", { castShadows: false }, { castShadows: true }).own).toEqual([]);
    expect(reset("ColliderComponent", "shape-radius", { shape: { kind: "sphere", radius: 200 } }, { shape: { kind: "sphere", radius: 100 } }).own).toEqual([]);
    // A row over several properties writes each of them.
    expect(reset("RigidBodyComponent", "lockPosition", { lockPositionX: true, lockPositionZ: true }, {}).own).toEqual([]);
    expect(reset("RigidBodyComponent", "lockPosition", { lockPositionX: true, lockPositionY: false }, { lockPositionY: true }).own).toEqual([]);
    expect(reset("2DPanelComponent", "nineSliceMargin", { marginLeft: 0.1, marginTop: 0.5 }, { marginTop: 0.25 }).own).toEqual([]);
  });

  it.each([["on its own", false], ["in a Vertical Box's slot", true]])("goes back to following the Class on every row of every engine component %s", (_label, slotted) => {
    type EditRow = { id: string; kind: string; value?: unknown; defaultValue?: unknown; disabled?: boolean; min?: number; max?: number; options?: ReadonlyArray<{ value: string }>; onChange?: (value: unknown) => void };
    const other = (row: EditRow): unknown => {
      if (row.kind === "boolean") return !row.value;
      if (row.kind === "number") return [Number(row.value) + 1, Number(row.value) - 1, ((row.min ?? 0) + (row.max ?? 1)) / 2].find((value) => value !== row.value && value >= (row.min ?? -Infinity) && value <= (row.max ?? Infinity));
      if (row.kind === "enum" || row.kind === "alignment") return row.options?.find((option) => option.value !== row.value)?.value;
      if (row.kind === "flags") return Number(row.value) ^ 1;
      if (row.kind === "text") return `${String(row.value)}x`;
      if (row.kind === "asset") return "other";
      if (row.kind === "margin" || row.kind === "vector3" || row.kind === "color") {
        const [first, ...rest] = row.value as number[];
        return [first! > 0.5 ? first! / 2 : first! + 0.25, ...rest];
      }
      return undefined;
    };
    const kept: string[] = [];
    let checked = 0;
    for (const classId of ENGINE_COMPONENT_CLASS_IDS) {
      if (slotted && !classId.startsWith("2D")) continue;
      const parentId = slotted ? "box" : null;
      const shape = { ...template(classId, defaultPropertiesFor(classId)), parentId };
      let component: SerializedComponent;
      const rowsNow = () => {
        const { rows, update } = rowsFor(component, slotted ? { actorComponents: () => [{ id: "box", classId: "2DVerticalBoxComponent", properties: {} }, component] } : {}, shape);
        update.mockImplementation((property: string, value: unknown, alsoSet?: Record<string, unknown>) => {
          component = patchInspectorComponentField(component, property, value, alsoSet);
        });
        return rows as unknown as EditRow[];
      };
      component = { id: "c", classId, properties: { ...shape.properties }, parentId };
      for (const { id } of rowsNow()) {
        component = { id: "c", classId, properties: { ...shape.properties }, parentId };
        const row = rowsNow().find((entry) => entry.id === id)!;
        const value = other(row);
        if (value === undefined || row.disabled || row.defaultValue === undefined) continue;
        row.onChange!(value);
        const edited = rowsNow().find((entry) => entry.id === id);
        if (!edited || jsonEqual(edited.value, edited.defaultValue)) continue;
        edited.onChange!(edited.defaultValue);
        checked += 1;
        const own = [...overriddenComponentFields(component, shape)];
        if (own.length > 0) kept.push(`${classId} ${id.slice("actor-1-c-".length)}: ${own.join(", ")}`);
      }
    }
    expect(checked).toBeGreaterThan(300);
    expect(kept).toEqual([]);
  });

  it("brings a Collider Shape's extents and a Custom preset's layers back with the Class's choice", () => {
    const box = { kind: "box", halfExtents: { x: 1, y: 2, z: 3 } };
    expect(reset("ColliderComponent", "shape-kind", { shape: { kind: "sphere", radius: 50 } }, { shape: box })).toMatchObject({ own: [], properties: { shape: box } });
    const custom = { collisionPreset: "custom", layer: 2, mask: 3, overlapMask: 4 };
    expect(reset("ColliderComponent", "collisionPreset", { collisionPreset: "default", layer: 1, mask: 0xffffffff, overlapMask: 0 }, custom)).toMatchObject({ own: [], properties: custom });
  });

  it("stores the value typed, not the Class's, where the component's own limits make the Class's read differently", () => {
    // The Class's untouched Inner Angle (360) reads as its Outer Angle, 90; the copy's Outer Angle is 180.
    const light = defaultPropertiesFor("Light2DComponent");
    expect(reset("Light2DComponent", "innerAngle", { outerAngle: 180 }, { ...light, outerAngle: 90 }).properties).toMatchObject({ outerAngle: 180, innerAngle: 90 });
    const slider = defaultPropertiesFor("2DSliderComponent");
    expect(reset("2DSliderComponent", "value", { max: 10 }, { ...slider, max: 1, value: 5 }).properties).toMatchObject({ max: 10, value: 1 });
    // The copy's own Model would show its Materials where the Class's Box shows none.
    expect(reset("MeshComponent", "materialGuid", { assetGuid: "mesh-1" }, { assetGuid: null, meshKind: "box" }).properties).toMatchObject({ assetGuid: "mesh-1", materialGuid: null, materialSource: "override" });
  });

  it("keeps a Landscape's sculpted heights when its Cells are Reset", () => {
    const sculpted = parseLandscapeProperties({ subdivisions: 16 });
    sculpted.heights.fill(50);
    const { properties, own } = reset("LandscapeComponent", "subdivisions", { ...serializeLandscapeProperties(sculpted) }, {});
    const after = parseLandscapeProperties(properties);
    expect([after.subdivisions, Math.round(after.heights[0]!)]).toEqual([parseLandscapeProperties({}).subdivisions, 50]);
    expect(own).toEqual(expect.arrayContaining(["subdivisions", "data"]));
  });

  it("gives a Mesh its Model's Materials or the Class's Material back on Reset", () => {
    const model = { assetGuid: "mesh-1" };
    expect(reset("MeshComponent", "materialGuid", { materialGuid: "wood" }, model).own).toEqual([]);
    expect(reset("MeshComponent", "materialGuid", { materialGuid: "wood" }, { assetGuid: null, meshKind: "box" }).own).toEqual([]);
    expect(reset("MeshComponent", "materialGuid", { materialGuid: "wood" }, { ...model, materialGuid: null }).own).toEqual([]);
    // As a new Actor Class's Box stores it.
    expect(reset("MeshComponent", "materialGuid", { materialGuid: "wood" }, { assetGuid: null, meshKind: "box", materialGuid: null }).own).toEqual([]);
    expect(reset("MeshComponent", "materialGuid", { materialGuid: "wood", materialSource: undefined }, { ...model, materialGuid: null, materialSource: "override" }).own).toEqual([]);
    expect(reset("MeshComponent", "materialGuid", { materialGuid: null, materialSource: "override" }, { ...model, materialGuid: "stone" }).own).toEqual([]);
  });

  it("gives a Cubemap sky's face the Class's Texture back on Reset, leaving the other faces", () => {
    const faces = (px: string | null, ny: string | null) => ({ ...emptySkyboxFaces(), px, ny });
    const sky = { ...defaultPropertiesFor("SkyboxComponent"), sky: "cubemap" };
    expect(reset("SkyboxComponent", "faces.px", { faces: faces("mine", null) }, { ...sky, faces: faces("shared", null) }).own).toEqual([]);
    expect(reset("SkyboxComponent", "faces.px", { faces: faces("mine", "ground") }, { ...sky, faces: faces("shared", null) }).properties.faces).toEqual(faces("shared", "ground"));
  });

  it("Resets a slot row to the Class's value, keeping only the slot settings the component still has of its own", () => {
    const slotted: Partial<ComponentPropertyContext> = { actorComponents: () => [{ id: "box", classId: "2DVerticalBoxComponent", properties: {} }, { id: "c", classId: "2DPanelComponent", properties: {}, parentId: "box" }] };
    const alignment = (layoutSlot: Record<string, unknown>, shared: Record<string, unknown>) => reset("2DPanelComponent", "slot-horizontalAlignment", { layoutSlot }, shared, slotted);
    expect(alignment({ horizontalAlignment: "center" }, {}).own).toEqual([]);
    expect(alignment({ horizontalAlignment: "center", paddingLeft: 4 }, { layoutSlot: { paddingLeft: 4 } })).toMatchObject({ own: [], properties: { layoutSlot: { paddingLeft: 4 } } });
    expect(alignment({ horizontalAlignment: "center", paddingLeft: 9 }, { layoutSlot: { paddingLeft: 4 } }).properties.layoutSlot).toMatchObject({ paddingLeft: 9 });
    // The slot's Padding, never the nine-slice borders, whose row ids end alike.
    expect(reset("2DPanelComponent", "slot-padding", { layoutSlot: { paddingLeft: 9 } }, { marginTop: 0.25, layoutSlot: { paddingLeft: 4 } }, slotted).own).toEqual([]);
  });

  it("offers the Class's value on rows without a default of their own, but never on Save Game variables", () => {
    const points = (count: number) => ({ points: Array.from({ length: count }, (_, index) => [0, 0, index * 100]) });
    expect(resets("SplineComponent", points(2), points(4))["point-1"]).toEqual([0, 0, 100]);
    // Adding and removing points makes up or drops positions, so the count cannot give the Class's path back.
    expect(resets("SplineComponent", points(2), points(4)).pointCount).toBeUndefined();
    const collider = defaultPropertiesFor("ColliderComponent");
    expect(resets("ColliderComponent", collider, { ...collider, collisionPreset: "custom", mask: 5, overlapMask: 2 }).responses).toEqual({ mask: 5, overlapMask: 2 });
  });

  it("Resets a placed 2D root's Size to Content to the Class's, reading the scene but never writing it for that", () => {
    const write = vi.fn();
    const panel = (sizeToContent: boolean) => ({ layoutContainer: { sizeToContent } });
    const { rows } = rowsFor({ id: "c", classId: "2DPanelComponent", properties: panel(true) },
      { elementSizeToContent: () => ({ value: true, write }) }, template("2DPanelComponent", {}));
    const row = rows.find((entry) => entry.id === "actor-1-c-size-to-content");
    expect(row).toMatchObject({ kind: "boolean", value: true, defaultValue: false });
    if (row?.kind !== "boolean") throw new Error("Missing Size to Content row");
    row.onChange(false);
    expect(write.mock.calls).toEqual([[false]]);
  });

  it("Resets the Render Transform and Particle Parameters to the Class's", () => {
    const shared = (classId: string, properties: Record<string, unknown>) => template(classId, properties);
    const transform = componentRenderTransformPropertyRows("actor-1", { id: "c", classId: "2DPanelComponent", properties: {} }, vi.fn(),
      { template: shared("2DPanelComponent", { renderTransform: { translation: [0, 0], rotation: 30, scale: [2, 2], shear: [0, 0], pivot: [0.5, 0.5] } }) });
    expect(transform.map((row) => [row.id.slice("actor-1-c-render-".length), (row as { defaultValue?: unknown }).defaultValue])).toMatchObject([
      ["translation", [0, 0, 0]], ["rotation", 30], ["scale", [2, 2, 0]], ["shear", [0, 0, 0]], ["pivot", [0.5, 0.5, 0]],
    ]);
    const [rate] = particleParameterOverrideRows("actor-1", { id: "c", classId: "ParticleComponent", properties: { parameterOverrides: { Rate: [9] } } },
      [{ name: "Rate", type: "float", defaultValue: [1], overridden: false, slots: [0] }], vi.fn(), shared("ParticleComponent", { parameterOverrides: { Rate: [5] } }));
    expect(rate).toMatchObject({ value: 9, defaultValue: 5 });
  });

  it.each([
    ["the System's default when the Class overrides nothing", {}, undefined],
    ["the System's default when the Class overrides another", { parameterOverrides: { Size: [3] } }, { Size: [3] }],
    ["the Class's value", { parameterOverrides: { Rate: [5] } }, { Rate: [5] }],
  ])("stores what the Class does when a Particle Parameter is Reset to %s", (_label, shared, stored) => {
    const update = vi.fn();
    const own = { ...(shared as { parameterOverrides?: Record<string, number[]> }).parameterOverrides, Rate: [9] };
    const [rate] = particleParameterOverrideRows("actor-1", { id: "c", classId: "ParticleComponent", properties: { parameterOverrides: own } },
      [{ name: "Rate", type: "float", defaultValue: [1], overridden: false, slots: [0] }], update, template("ParticleComponent", shared));
    if (rate?.kind !== "number") throw new Error("Missing Rate row");
    rate.onChange(rate.defaultValue!);
    expect(update).toHaveBeenLastCalledWith("parameterOverrides", stored);
  });

  it("edits 2D Panel nine-slice borders as one clamped Nine Slice Margin row whose Reset targets the prefab's four sides", () => {
    const { rows, update } = rowsFor({ id: "panel", classId: "2DPanelComponent", properties: { marginLeft: 0.1, marginRight: 0.3 } });
    const margin = rows.find((row) => row.id === "actor-1-panel-nineSliceMargin");
    expect(rows.filter((row) => row.label.includes("Margin")).map((row) => row.label)).toEqual(["Nine Slice Margin"]);
    expect(margin).toMatchObject({ kind: "margin", value: [0.1, 0, 0.3, 0], min: 0, max: 1, defaultValue: [0, 0, 0, 0] });
    if (margin?.kind !== "margin") throw new Error("Missing Margin row");
    margin.onChange([0.1, 0.2, 0.3, 0]);
    expect(update).toHaveBeenLastCalledWith("marginTop", 0.2, undefined);
    expect(resets("2DPanelComponent", { marginLeft: 0.1 }, { marginTop: 0.25 }).nineSliceMargin).toEqual([0, 0.25, 0, 0]);
  });

  it("exposes 2D Text Font, Renderer, and Hit Test without a grid text row", () => {
    const text = rowsFor(
      {
        id: "label",
        classId: "2DTextComponent",
        properties: {
          text: "Hello",
          fontAssetGuid: "font-1",
          renderer: "msdf",
          hitTest: "block",
        },
      },
      {
        fontHasMsdfJson: (guid) => guid === "font-1",
        fontHasMsdfPng: (guid) => guid === "font-1",
      },
    );
    expect(text.rows.find((row) => row.id.endsWith("-text"))).toBeUndefined();
    expect(text.rows.find((row) => row.id.endsWith("-fontAssetGuid"))).toMatchObject({
      kind: "asset",
      value: "font-1",
    });
    const material = text.rows.find((row) => row.id.endsWith("-materialGuid"));
    expect(material?.kind).toBe("asset");
    if (material?.kind === "asset") material.onPick?.();
    expect(text.onPickAsset).toHaveBeenCalledWith(expect.objectContaining({ property: "materialGuid", materialDomain: "text" }));
    const renderer = text.rows.find((row) => row.id.endsWith("-renderer"));
    expect(renderer).toMatchObject({
      kind: "enum",
      value: "msdf",
    });
    if (renderer?.kind === "enum") {
      expect(renderer.options.find((option) => option.value === "msdf")?.disabled).toBe(
        false,
      );
    }
    expect(text.rows.find((row) => row.id.endsWith("-hitTest"))).toMatchObject({
      kind: "enum",
      value: "block",
    });
    expect(text.rows.find((row) => row.id.endsWith("-wrapWidth"))).toMatchObject({
      kind: "slider",
      value: 0,
    });
    expect(text.rows.find((row) => row.id.endsWith("-wrapHeight"))).toMatchObject({
      kind: "slider",
      value: 0,
    });
    expect(text.rows.find((row) => row.id.endsWith("-alignment"))).toMatchObject({
      kind: "alignment",
      axis: "horizontal",
      variant: "text",
      value: "left",
    });
    const vertical = text.rows.find((row) => row.id.endsWith("-verticalAlignment"));
    expect(vertical).toMatchObject({ kind: "alignment", axis: "vertical", value: "center", defaultValue: "center" });
    if (vertical?.kind !== "alignment") throw new Error("expected an alignment row");
    expect(vertical.options.map((option) => option.glyph)).toEqual(["start", "center", "end"]);
    const blocked = rowsFor({
      id: "plain",
      classId: "2DRichTextComponent",
      properties: { renderer: "msdf" },
    });
    const blockedRenderer = blocked.rows.find((row) =>
      row.id.endsWith("-renderer"),
    );
    expect(blockedRenderer).toMatchObject({ kind: "enum", value: "bitmap" });
    if (blockedRenderer?.kind === "enum") {
      expect(
        blockedRenderer.options.find((option) => option.value === "msdf")?.disabled,
      ).toBe(true);
    }
  });

  it("lists the project's custom easing curves as Appear Transitions, keeping a stored one whose Class is gone", () => {
    const transition = (appearTransition: string) => {
      const rich = rowsFor({ id: "label", classId: "2DRichTextComponent", properties: { appearModes: ["fade"], appearTransition } },
        { customEasingCurves: ["class:Snap"] });
      const row = rich.rows.find((entry) => entry.id.endsWith("-appearTransition"));
      if (row?.kind !== "enum") throw new Error("Expected the Appear Transition row");
      return { rich, row };
    };
    const { rich, row } = transition("class:Snap");
    expect(row.value).toBe("class:Snap");
    expect(row.options.slice(0, 2)).toEqual([{ value: "instant", label: "Instant" }, { value: "linear", label: "Linear" }]);
    expect(row.options.slice(-2)).toEqual([{ value: "bounceInOut", label: "Bounce In Out" }, { value: "class:Snap", label: "Snap (Custom)" }]);
    row.onChange("class:Snap");
    expect(rich.update).toHaveBeenCalledWith("appearTransition", "class:Snap");
    const gone = transition("class:Deleted").row;
    expect(gone.value).toBe("class:Deleted");
    expect(gone.options.slice(-2)).toEqual([{ value: "class:Snap", label: "Snap (Custom)" }, { value: "class:Deleted", label: "Deleted (Custom)" }]);
  });

  it("offers the Input Type list on a 2D Text Input only and writes the chosen type", () => {
    const { rows, update } = rowsFor({ id: "field", classId: "2DTextInputComponent", properties: { inputType: "email" } });
    const type = rows.find((row) => row.id.endsWith("-inputType"));
    if (type?.kind !== "enum") throw new Error("Missing Input Type row");
    expect(type.label).toBe("Input Type");
    expect(type.value).toBe("email");
    expect(type.options.map((option) => option.label)).toEqual(["Text", "Number", "Integer", "Email", "Password", "URL", "Phone"]);
    type.onChange("password");
    expect(update).toHaveBeenCalledWith("inputType", "password");
    const numeric = rowsFor({ id: "spinner", classId: "2DNumericInputComponent", properties: {} });
    expect(numeric.rows.some((row) => row.id.endsWith("-inputType"))).toBe(false);
  });

  it("edits rich-text reveal timing without exposing it on plain text", () => {
    const rich = rowsFor({
      id: "label", classId: "2DRichTextComponent",
      properties: { appearModes: ["fade", "scale"], appearInterval: 0.1, appearStart: "hidden" },
    });
    const interval = rich.rows.find((row) => row.id.endsWith("-appearInterval"));
    expect(interval?.kind).toBe("number");
    if (interval?.kind === "number") interval.onChange(0);
    expect(rich.update).toHaveBeenCalledWith("appearInterval", 0);
    const transition = rich.rows.find((row) => row.id.endsWith("-appearTransition"));
    expect(transition?.kind).toBe("enum");
    if (transition?.kind === "enum") transition.onChange("bounceOut");
    expect(rich.update).toHaveBeenCalledWith("appearTransition", "bounceOut");
    expect(rich.rows.find((row) => row.id.endsWith("-appearStart"))).toMatchObject({ kind: "enum", value: "hidden" });
    expect(rich.rows.find((row) => row.id.endsWith("-appearModes"))).toBeUndefined();
    const plain = rowsFor({ id: "label", classId: "2DTextComponent", properties: {} });
    expect(plain.rows.some((row) => row.id.includes("-appear"))).toBe(false);
  });

  it("shows the appear sound options only while Appear Sound is on", () => {
    const soundRows = (properties: Record<string, unknown>) => {
      const rich = rowsFor({ id: "label", classId: "2DRichTextComponent", properties: { appearModes: ["fade"], ...properties } });
      return { ...rich, sound: rich.rows.filter((row) => row.id.includes("-appearSound")) };
    };
    const off = soundRows({ appearSoundAssetGuid: "beep", appearSoundPlay: "once", appearSoundOffset: 0.2 });
    expect(off.sound.map((row) => row.label)).toEqual(["Appear Sound"]);
    const toggle = off.sound[0];
    if (toggle?.kind !== "boolean") throw new Error("Missing Appear Sound toggle");
    expect(toggle.value).toBe(false);
    toggle.onChange(true);
    expect(off.update).toHaveBeenCalledWith("appearSound", true);
    const on = soundRows({ appearSound: true, appearSoundAssetGuid: "beep", appearSoundPlay: "once", appearSoundOffset: 0.2 });
    expect(on.sound.map((row) => row.label)).toEqual(["Appear Sound", "Sound", "Sound Play", "Sound Offset"]);
    const [, asset, play, offset] = on.sound;
    expect(asset).toMatchObject({ kind: "asset", value: "beep", assetTypes: ["Audio"] });
    if (play?.kind !== "enum" || offset?.kind !== "number") throw new Error("Missing appear sound controls");
    expect(play.value).toBe("once");
    expect(play.options.map((option) => option.label)).toEqual([
      "Every Letter", "Every Other Letter", "Every Third Letter", "Every Fourth Letter", "Once", "Loop Until Finished",
    ]);
    play.onChange("loop");
    expect(on.update).toHaveBeenCalledWith("appearSoundPlay", "loop");
    expect(offset.value).toBe(0.2);
    offset.onChange(-1);
    expect(on.update).toHaveBeenCalledWith("appearSoundOffset", 0);
  });

  it.each([
    { modes: [], transition: "bounceOut", disabled: [true, true, true, true] },
    { modes: ["instant"], transition: "bounceOut", disabled: [true, false, true, false] },
    { modes: ["fade"], transition: "instant", disabled: [false, false, true, false] },
    { modes: ["fade", "scale"], transition: "bounceOut", disabled: [false, false, false, false] },
  ])("disables only ineffective reveal fields for $modes / $transition", ({ modes, transition, disabled }) => {
    const rich = rowsFor({
      id: "label", classId: "2DRichTextComponent",
      properties: {
        appearModes: modes, appearTransition: transition, appearInterval: 0.25, appearDuration: 0.8, appearStart: "hidden",
        appearSizeToRevealed: true,
      },
    });
    const reveal = ["appearTransition", "appearInterval", "appearDuration", "appearSizeToRevealed"]
      .map((key) => rich.rows.find((row) => row.id.endsWith(`-${key}`)));
    expect(reveal.map((row) => row?.disabled)).toEqual(disabled);
    expect(reveal.map((row) => row && "value" in row ? row.value : undefined)).toEqual([transition, 0.25, 0.8, true]);
    const typed = reveal[3];
    if (typed?.kind === "boolean") typed.onChange(false);
    expect(rich.update).toHaveBeenCalledWith("appearSizeToRevealed", false);
    const start = rich.rows.find((row) => row.id.endsWith("-appearStart"));
    expect(start?.disabled).not.toBe(true);
    if (start?.kind === "enum") start.onChange("play");
    expect(rich.update).toHaveBeenCalledWith("appearStart", "play");
  });

  it("writes renderer back to bitmap when the Font no longer has an MSDF pair", () => {
    const text = rowsFor(
      {
        id: "label",
        classId: "2DTextComponent",
        properties: {
          fontAssetGuid: "font-1",
          renderer: "msdf",
        },
      },
      {
        fontHasMsdfJson: (guid) => guid === "font-1" || guid === "font-json-only",
        fontHasMsdfPng: (guid) => guid === "font-1",
      },
    );
    const font = text.rows.find((row) => row.id.endsWith("-fontAssetGuid"));
    if (font?.kind !== "asset") throw new Error("Missing Font row");
    font.onChange("font-json-only");
    font.onChange("font-1");
    font.onChange(null);
    // One write per pick: Details applies each update to its render snapshot,
    // so a separate renderer write would restore the previous font.
    expect(text.update.mock.calls).toEqual([
      ["fontAssetGuid", "font-json-only", { renderer: "bitmap" }],
      ["fontAssetGuid", "font-1", undefined],
      ["fontAssetGuid", null, { renderer: "bitmap" }],
    ]);
  });

  it("offers MSDF to a text without a Font when the Default Font has an atlas pair, and says why not otherwise", () => {
    const fonts = {
      fontHasMsdfJson: (guid: string | null | undefined) => guid === "atlas" || guid === "json-only",
      fontHasMsdfPng: (guid: string | null | undefined) => guid === "atlas",
    };
    const renderer = (defaultFontGuid: string | null, properties: Record<string, unknown> = {}) => {
      const text = rowsFor({ id: "label", classId: "2DTextComponent", properties: { renderer: "msdf", ...properties } }, { ...fonts, defaultFontGuid });
      const row = text.rows.find((entry) => entry.id.endsWith("-renderer"));
      if (row?.kind !== "enum") throw new Error("Missing Renderer row");
      return { row, msdf: row.options.find((option) => option.value === "msdf"), font: text.rows.find((entry) => entry.id.endsWith("-fontAssetGuid")), update: text.update };
    };
    const ready = renderer("atlas");
    expect(ready.row).toMatchObject({ value: "msdf", status: undefined });
    expect(ready.msdf?.disabled).toBe(false);
    expect(ready.row.description).toContain("Default Font's atlas");
    ready.row.onChange("msdf");
    expect(ready.update).toHaveBeenLastCalledWith("renderer", "msdf");
    // The Default Font without a full pair: Bitmap, with the reason naming the Default Font.
    const partial = renderer("json-only");
    expect(partial.row).toMatchObject({ value: "bitmap", status: "The Default Font has MSDF JSON but no atlas PNG. Import the matching PNG." });
    expect(partial.msdf?.disabled).toBe(true);
    expect(renderer("plain").row.status).toBe("The Default Font has no MSDF atlas. Open it and use Import MSDF Atlas, or Import a JSON + PNG pair.");
    expect(renderer(null).row.status).toBe("Choose a Font, or set a Default Font in Project Settings, that has an MSDF atlas (JSON + PNG).");
    // A Font of its own decides alone, whatever the Default Font has.
    expect(renderer("atlas", { fontAssetGuid: "plain" }).row).toMatchObject({ value: "bitmap", status: "This Font has no MSDF atlas. Open it and use Import MSDF Atlas, or Import a JSON + PNG pair." });
    // Clearing the Font keeps MSDF when the Default Font can draw it.
    const own = renderer("atlas", { fontAssetGuid: "plain" });
    if (own.font?.kind !== "asset") throw new Error("Missing Font row");
    own.font.onChange(null);
    expect(own.update).toHaveBeenLastCalledWith("fontAssetGuid", null, undefined);
  });

  it("swaps Size and Renderer for a whole-number Scale when the Font, or the project default, is a pixel font", () => {
    const fontPixelSize = (guid: string | null | undefined) => (guid ?? "default-ark") === "default-ark" ? 12 : guid === "ark-10" ? 10 : 0;
    const labels = (properties: Record<string, unknown>) =>
      rowsFor({ id: "label", classId: "2DTextComponent", properties }, { fontPixelSize }).rows.map((row) => row.label);
    expect(labels({ fontAssetGuid: "body" })).toEqual(expect.arrayContaining(["Renderer", "Size"]));
    expect(labels({ fontAssetGuid: "body" })).not.toContain("Scale");
    for (const fontAssetGuid of [null, "ark-10"]) {
      expect(labels({ fontAssetGuid })).toContain("Scale");
      expect(labels({ fontAssetGuid })).not.toContain("Size");
      expect(labels({ fontAssetGuid })).not.toContain("Renderer");
    }
    const text = rowsFor({ id: "label", classId: "2DRichTextComponent", properties: { fontAssetGuid: "ark-10", pixelScale: 3 } }, { fontPixelSize });
    const scale = text.rows.find((row) => row.label === "Scale");
    if (scale?.kind !== "number") throw new Error("Missing Scale row");
    expect(scale).toMatchObject({ value: 3, min: 1, max: 64, precision: 0, defaultValue: 1, status: "30 px" });
    scale.onChange(4.4);
    scale.onChange(0);
    expect(text.update.mock.calls).toEqual([["pixelScale", 4], ["pixelScale", 1]]);
    expect(text.rows.some((row) => row.id.endsWith("-pixelScale") && row.label !== "Scale")).toBe(false);
  });
});

it("edits slider visual asset slots independently and exposes ordered range values", () => {
  const { rows, update, onPickAsset } = rowsFor({ id: "range", classId: "2DRangeSliderComponent", properties: { min: 10, max: 50, lowerValue: 20, upperValue: 40, trackMaterialGuid: "track", thumbTextureGuid: "thumb" } });
  const track = rows.find(row => row.label === "Track Material");
  const thumb = rows.find(row => row.label === "Thumb Texture");
  if (track?.kind !== "asset" || thumb?.kind !== "asset") throw new Error("Missing slider visuals");
  track.onPick();
  expect(onPickAsset).toHaveBeenLastCalledWith(expect.objectContaining({ property: "trackMaterialGuid", allowedTypes: ["Material", "MaterialInstance"] }));
  thumb.onChange("replacement");
  expect(update).toHaveBeenLastCalledWith("thumbTextureGuid", "replacement");
  const lower = rows.find(row => row.label === "Lower Value");
  expect(lower).toMatchObject({ kind: "number", value: 20, min: 10, max: 40 });
});

it("turns a Physics Constraint's frame only on the edited axis, past 90 degrees", () => {
  let component: SerializedComponent = { id: "joint", classId: "PhysicsConstraintComponent", properties: { kind: "fixed" } };
  const frame = () => {
    const { rows, update } = rowsFor(component);
    const row = rows.find((entry) => entry.label === "Local Frame Rotation");
    if (row?.kind !== "vector3") throw new Error("Missing Local Frame Rotation row");
    return { row, update };
  };
  for (const x of [95, 120]) {
    const { row, update } = frame();
    row.onChange([x, row.value[1], row.value[2]]);
    const [property, value] = update.mock.calls[0]!;
    component = { ...component, properties: { ...component.properties, [property]: value } };
  }
  expect(frame().row.value.map((angle) => Math.round(angle))).toEqual([120, 0, 0]);
});

it("turns the frames of several placed Physics Constraints alike, past 90 degrees", () => {
  const template: SerializedComponent = { id: "prefab", classId: "PhysicsConstraintComponent", properties: { kind: "fixed" }, parentId: null };
  const placed = ["one", "two"].map((id): SerializedComponent => ({ id, classId: "PhysicsConstraintComponent", properties: { kind: "fixed" } }));
  const frame = () => {
    const rows = placed.map((component, index) => {
      const { rows, update } = rowsFor(component, { rotation: { field: "one,two", item: component.id } }, template);
      update.mockImplementation((property: string, value: unknown) => { placed[index] = { ...component, properties: { ...component.properties, [property]: value } }; });
      return rows;
    });
    const row = mergePropertyRows(rows, { key: (entry) => entry.label, batch: (apply) => apply() }).find((entry) => entry.label === "Local Frame Rotation");
    if (row?.kind !== "vector3") throw new Error("Missing Local Frame Rotation row");
    return row;
  };
  for (const x of [80, 100, 120]) {
    const row = frame();
    row.onChange([x, row.value[1], row.value[2]]);
    expect(frame().mixed, `X ${x}`).toBe(false);
    expect(frame().value.map((angle) => Math.round(angle)), `X ${x}`).toEqual([x, 0, 0]);
  }
  expect(placed[0]!.properties.frameA).toEqual(placed[1]!.properties.frameA);
});

it("edits a Landscape's size, cells, collisions and landscape Material without exposing its heights or paint weights", async () => {
  const { parseLandscapeProperties, serializeLandscapeProperties } = await import("@haptic/core");
  const sculpted = serializeLandscapeProperties(parseLandscapeProperties({
    width: 32,
    depth: 32,
    subdivisions: 4,
    heights: Float32Array.from({ length: 25 }, (_, i) => (i === 12 ? 3 : 0)),
    materialGuid: "ground",
  }));
  const { rows, update, onPickAsset } = rowsFor({ id: "terrain", classId: "LandscapeComponent",
    properties: { ...sculpted } });
  expect(rows.map((row) => row.label)).toEqual(["Size", "Cells", "Landscape Collisions", "Landscape Material"]);
  // Size is centimetres within 1 m to 4096 m: the 64 m default fits, and a larger value stops at the limit.
  const size = rows.find((row) => row.label === "Size");
  if (size?.kind !== "vector3") throw new Error("Missing Size row");
  size.onChange([6400, 500_000, 0]);
  expect(update).toHaveBeenLastCalledWith("width", 6400, { depth: 409_600 });

  const cells = rows.find((row) => row.label === "Cells");
  if (cells?.kind !== "number") throw new Error("Missing Cells row");
  cells.onChange(8);
  // The height and weight grids are resampled and serialized into compact HPLD data in the same edit.
  expect(update).toHaveBeenLastCalledWith("subdivisions", 8, {
    data: expect.any(String),
  });
  const alsoSet = update.mock.lastCall![2] as { data: string | null };
  const decoded = parseLandscapeProperties({ subdivisions: 8, data: alsoSet.data });
  expect([decoded.heights.length, decoded.weights.length]).toEqual([81, 81 * 4]);
  expect(decoded.heights[4 * 9 + 4]).toBeCloseTo(3, 4);

  const material = rows.find((row) => row.label === "Landscape Material");
  if (material?.kind !== "asset") throw new Error("Missing Landscape Material row");
  expect(material.value).toBe("ground");
  material.onPick();
  expect(onPickAsset).toHaveBeenLastCalledWith(expect.objectContaining({ property: "materialGuid", materialDomain: "landscape" }));
});

it("shows no raw Foliage instance data or group id", () => {
  const { rows } = rowsFor({ id: "grass", classId: "FoliageComponent",
    properties: { groupId: "group-1", batches: [{ modelGuid: "m", transforms: [[0, 0, 0, 0, 1]] }] } });
  expect(rows).toEqual([]);
});

it.each(UI_CONTROL_2D_CLASS_IDS)("offers %s a Disabled Material after its background's look, and says when it is drawn", (classId) => {
  const { rows } = rowsFor({ id: "c", classId, properties: defaultPropertiesFor(classId) });
  const at = rows.findIndex((row) => row.id === "actor-1-c-disabledMaterialGuid");
  expect([rows[at - 1]?.label, rows[at]?.label, rows[at]?.description]).toEqual(["Background Texture", "Disabled Material", "Drawn in place of the background while Enabled is off."]);
});

describe("Material slots by domain", () => {
  // One Material of each domain; "inst" is a Material Instance whose root is a Decal Material.
  const domains: Record<string, string> = {
    surface: "surface", landscape: "landscape", postProcess: "postProcess", particle: "particle", text: "text", decal: "decal", ui: "ui", portal: "portal", inst: "decal",
  };
  const context = { materialDomain: (guid: string) => domains[guid], assetType: () => "Material" };

  it.each([
    ["MeshComponent", "materialGuid", "surface"],
    ["DynamicRuntimeMeshComponent", "materialGuid", "surface"],
    ["CableComponent", "materialGuid", "surface"],
    ["MirrorComponent", "materialGuid", "surface"],
    ["PortalComponent", "materialGuid", "portal"],
    ["2DMaterialComponent", "materialGuid", "ui"],
    ["2DJoystickComponent", "backgroundMaterialGuid", "ui"],
    ["2DJoystickComponent", "joystickMaterialGuid", "ui"],
    ["2DCheckboxComponent", "backgroundMaterialGuid", "ui"],
    ["2DCheckboxComponent", "disabledMaterialGuid", "ui"],
    ["2DSliderComponent", "thumbMaterialGuid", "ui"],
    ["LandscapeComponent", "materialGuid", "landscape"],
    ["DecalComponent", "materialGuid", "decal"],
    ["2DTextComponent", "materialGuid", "text"],
    ["2DPostProcessingPanelComponent", "materialGuid", "postProcess"],
  ])("%s's %s picks, pastes and keeps only %s Materials", (classId, property, domain) => {
    const { rows, onPickAsset } = rowsFor({ id: "c", classId, properties: { ...defaultPropertiesFor(classId), [property]: domain } }, context);
    const row = rows.find((entry) => entry.id === `actor-1-c-${property}`);
    if (row?.kind !== "asset") throw new Error(`Missing ${property} row`);
    row.onPick();
    expect(onPickAsset).toHaveBeenLastCalledWith(expect.objectContaining({ property, materialDomain: domain }));
    expect(Object.keys(domains).filter((guid) => row.acceptsAsset?.(guid))).toEqual(Object.keys(domains).filter((guid) => domains[guid] === domain));
    expect(row.error).toBeUndefined();
  });

  // The Simulation Inspector has a running component's class but not its rows: its lookup must name the row's domain.
  it.each([
    ["MeshComponent", {}], ["DynamicRuntimeMeshComponent", {}], ["CableComponent", {}], ["MirrorComponent", {}], ["PortalComponent", {}],
    ["LandscapeComponent", {}], ["DecalComponent", {}], ["2DTextComponent", {}], ["2DRichTextComponent", {}],
    ["2DMaterialComponent", {}], ["2DPanelComponent", { source: "material" }], ["2DPostProcessingPanelComponent", {}],
  ])("names %s's Material domain for the Simulation Inspector as its Inspector row draws", (classId, properties) => {
    const { rows, onPickAsset } = rowsFor({ id: "c", classId, properties: { ...defaultPropertiesFor(classId), ...properties, materialGuid: null } }, context);
    const row = rows.find((entry) => entry.id === "actor-1-c-materialGuid");
    if (row?.kind !== "asset") throw new Error("Missing materialGuid row");
    row.onPick();
    expect(onPickAsset).toHaveBeenLastCalledWith(expect.objectContaining({ materialDomain: componentMaterialDomain(classId) }));
    expect(componentMaterialDomain(classId)).toBeDefined();
  });

  it("flags a slot that already holds a Material of another domain, and an Instance by its root's domain", () => {
    const decalOnMesh = rowsFor({ id: "c", classId: "MeshComponent", properties: { meshKind: "box", materialGuid: "inst" } }, context)
      .rows.find((entry) => entry.id === "actor-1-c-materialGuid");
    expect(decalOnMesh).toMatchObject({ kind: "asset", value: "inst", error: "Needs a Surface Material; this is a Decal Material." });
    const surfaceOnDecal = rowsFor({ id: "c", classId: "DecalComponent", properties: { materialGuid: "surface" } }, context)
      .rows.find((entry) => entry.id === "actor-1-c-materialGuid");
    expect(surfaceOnDecal).toMatchObject({ error: "Needs a Decal Material; this is a Surface Material." });
    const surfaceOnPanel = rowsFor({ id: "c", classId: "2DPanelComponent", properties: { source: "material", materialGuid: "surface" } }, context)
      .rows.find((entry) => entry.id === "actor-1-c-materialGuid");
    expect(surfaceOnPanel).toMatchObject({ error: "Needs a User Interface Material; this is a Surface Material." });
  });

  it("still pastes a Mesh's Model Materials onto a Mesh with a Model", () => {
    const row = rowsFor({ id: "c", classId: "MeshComponent", properties: { assetGuid: "mesh-1", materialGuid: null } }, context)
      .rows.find((entry) => entry.id === "actor-1-c-materialGuid");
    if (row?.kind !== "asset") throw new Error("Missing Material row");
    expect([MODEL_MATERIALS_PICKER_VALUE, "surface", "decal"].map((guid) => row.acceptsAsset?.(guid))).toEqual([true, true, false]);
  });
});

describe("2D visual Tint and Opacity rows", () => {
  const cases: Array<[string, Record<string, unknown>, string[], string]> = [
    ["2DTextureComponent", {}, ["Tint", "Opacity"], "Texture"],
    ["2DMaterialComponent", {}, ["Tint", "Opacity"], "Material"],
    ["2DPanelComponent", {}, ["Tint", "Opacity"], "Nine Slice Margin"],
    ["2DTextComponent", {}, ["Opacity"], "Underline"],
    ["2DRichTextComponent", {}, ["Opacity"], "Underline"],
    ["2DPainterComponent", {}, ["Opacity"], "Fill Rule"],
    ["2DJoystickComponent", {}, ["Opacity"], "Joystick Radius"],
    ["2DSliderComponent", {}, ["Tint", "Opacity"], "Text Color"],
    ["2DBackgroundBlurComponent", {}, ["Tint", "Opacity"], "Blur Strength"],
  ];

  it.each(cases)("ends %s's appearance rows with its style rows, with Reset defaults and no raw rows", (classId, properties, labels, after) => {
    const { rows, update } = rowsFor({ id: "c", classId, properties: { ...defaultPropertiesFor(classId), ...properties, tint: [1, 0.5, 0.25, 1], opacity: 0.4 } });
    const style = rows.filter((row) => row.id === "actor-1-c-tint" || row.id === "actor-1-c-opacity");
    expect(style.map((row) => row.label)).toEqual(labels);
    // Right after the class's last appearance row, Tint before Opacity.
    const at = rows.indexOf(style[0]!);
    if (classId !== "2DSliderComponent") expect(rows[at - 1]?.label).toBe(after);
    expect(rows.slice(at, at + style.length)).toEqual(style);
    expect(rows.filter((row) => /^(Tint|Opacity)$/i.test(row.label))).toHaveLength(labels.length);
    const opacity = style.find((row) => row.label === "Opacity");
    expect(opacity).toMatchObject({ kind: "number", value: 0.4, defaultValue: 1, min: 0, max: 1 });
    if (opacity?.kind !== "number") throw new Error("Missing Opacity row");
    opacity.onChange(1);
    expect(update).toHaveBeenLastCalledWith("opacity", 1);
    const tint = style.find((row) => row.label === "Tint");
    if (labels.includes("Tint")) {
      expect(tint).toMatchObject({ kind: "color4", value: [1, 0.5, 0.25, 1], defaultValue: [1, 1, 1, 1] });
      if (tint?.kind !== "color4") throw new Error("Missing Tint row");
      tint.onChange([1, 1, 1, 1]);
      expect(update).toHaveBeenLastCalledWith("tint", [1, 1, 1, 1]);
    }
    // Tooltips belong to other rows; these two need none.
    for (const row of style) expect(row.description).toBeUndefined();
  });

  it("leads a 2D Background Blur with a Blur Strength slider, then its style, Corner Radius and Hit Test, ignoring by default", () => {
    const { rows: all, update } = rowsFor({ id: "c", classId: "2DBackgroundBlurComponent", properties: defaultPropertiesFor("2DBackgroundBlurComponent") });
    // After its Layout section: a blur holds children, so it has a slot parent's Container rows.
    expect(all.slice(0, 3).map((row) => row.label)).toEqual(["Content Padding", "Size to Content", "Clipping"]);
    const rows = all.slice(3);
    expect(rows.slice(0, 5).map((row) => row.label)).toEqual(["Blur Strength", "Tint", "Opacity", "Corner Radius", "Hit Test"]);
    expect(rows[0]).toMatchObject({ kind: "slider", value: 10, defaultValue: 10, min: 0, max: 100 });
    expect(rows[4]).toMatchObject({ kind: "enum", value: "ignore" });
    if (rows[0]?.kind !== "slider") throw new Error("Missing Blur Strength row");
    rows[0].onChange(40);
    expect(update).toHaveBeenLastCalledWith("blurStrength", 40);
    // Nothing else of its own, and no explanation under any row.
    expect(rows.filter((row) => /blur|corner/i.test(row.id))).toHaveLength(2);
    for (const row of rows.slice(0, 5)) expect(row.description).toBeUndefined();
  });

  const containers = ["2DVerticalBoxComponent", "2DHorizontalBoxComponent", "2DOverlayBoxComponent", "2DScrollBoxComponent", "2DSizeBoxComponent",
    "2DScaleBoxComponent", "2DWrapBoxComponent", "2DUniformGridComponent", "2DGridPanelComponent", "2DMaskPanelComponent", "2DSafeAreaComponent",
    "2DVirtualizedListComponent", "2DVirtualizedGridComponent", "2DButtonComponent", "2DPostProcessingPanelComponent"];

  it.each(containers)("gives %s, a container of visuals, an Opacity row and no Tint", (classId) => {
    const { rows, update } = rowsFor({ id: "c", classId, properties: { ...defaultPropertiesFor(classId), tint: [1, 0, 0, 1], opacity: 0.4 } });
    expect(rows.filter((row) => /^(Tint|Opacity)$/i.test(row.label)).map((row) => row.label)).toEqual(["Opacity"]);
    const opacity = rows.find((row) => row.id === "actor-1-c-opacity");
    expect(opacity).toMatchObject({ kind: "number", value: 0.4, defaultValue: 1, min: 0, max: 1 });
    if (opacity?.kind !== "number") throw new Error("Missing Opacity row");
    opacity.onChange(0.5);
    expect(update).toHaveBeenLastCalledWith("opacity", 0.5);
    expect(opacity.description).toBeUndefined();
  });

  it.each(["2DSpacerComponent", "2DMaskComponent", "2DFocusTargetComponent"])("gives %s, which holds no visuals, no Opacity", (classId) => {
    const { rows } = rowsFor({ id: "c", classId, properties: defaultPropertiesFor(classId) });
    expect(rows.filter((row) => /^(Tint|Opacity)$/i.test(row.label))).toEqual([]);
  });
});

describe("componentPropertySections", () => {
  const sections = (component: SerializedComponent, siblings: SerializedComponent[]) => {
    const context: ComponentPropertyContext = {
      sortingLayers: ["Default"], collisionLayers: ["Default"], physicsWorld: "2d", assetLabel: () => undefined,
      onPickAsset: () => {}, actorComponents: () => siblings,
    };
    const result = componentPropertySections("a", component, vi.fn(), context);
    return { layout: result.layout.map((row) => row.label), own: result.own.map((row) => row.label), rows: componentPropertyRows("a", component, vi.fn(), context) };
  };
  const component = (id: string, classId: string, parentId?: string): SerializedComponent =>
    ({ id, classId, parentId: parentId ?? null, properties: defaultPropertiesFor(classId) });

  it("puts a slotted Rich Text's slot rows and Size Limits in Layout, and keeps Wrap and its appear rows its own", () => {
    const box = component("box", "2DVerticalBoxComponent");
    const text = component("text", "2DRichTextComponent", "box");
    const { layout, own, rows } = sections(text, [box, text]);
    expect(layout).toEqual(["Size", "Fill Weight", "Horizontal Alignment", "Vertical Alignment", "Padding", "Min Width", "Max Width", "Min Height", "Max Height"]);
    expect(own).toEqual(expect.arrayContaining(["Wrap Width", "Wrap Height", "Appear Start", "Opacity"]));
    expect(own).not.toEqual(expect.arrayContaining(["Padding"]));
    // The flat rows are the Layout section, then the own section.
    expect(rows.map((row) => row.label)).toEqual([...layout, ...own]);
  });

  it("puts a slotted Panel's Container rows in Layout, after its slot rows and Size Limits, with no Size to Content", () => {
    const grid = component("grid", "2DGridPanelComponent");
    const panel = component("panel", "2DPanelComponent", "grid");
    const { layout, own } = sections(panel, [grid, panel]);
    // A placed panel is always its content: it has no Size to Content row. A placed Texture keeps its own size and the row.
    expect(layout).toEqual(["Row", "Column", "Row Span", "Column Span", "Horizontal Alignment", "Vertical Alignment", "Padding",
      "Min Width", "Max Width", "Min Height", "Max Height", "Content Padding", "Clipping"]);
    const texture = component("texture", "2DTextureComponent", "grid");
    expect(sections(texture, [grid, texture]).layout).toContain("Size to Content");
    expect(own[0]).toBe("Source");
    expect(own).toContain("Nine Slice Margin");
    expect(own).not.toContain("Clipping");
  });

  it("leaves a free element no Layout section but a slot parent's Container rows, and keeps a layout box's Clipping its own", () => {
    // A new 2D Panel sizes itself to its content, so it has Size Limits too.
    expect(sections(component("panel", "2DPanelComponent"), []).layout).toEqual(["Min Width", "Max Width", "Min Height", "Max Height", "Content Padding", "Size to Content", "Clipping"]);
    expect(sections(component("label", "2DTextComponent"), []).layout).toEqual([]);
    // A 2D Background Blur is a slot parent like a Panel: its Container rows are Layout, its own rows lead with Blur Strength.
    const blur = sections(component("blur", "2DBackgroundBlurComponent"), []);
    expect(blur.layout).toEqual(["Content Padding", "Size to Content", "Clipping"]);
    expect(blur.own[0]).toBe("Blur Strength");
    const box = sections(component("box", "2DHorizontalBoxComponent"), []);
    expect(box.layout).toEqual([]);
    expect(box.own.slice(-3)).toEqual(["Opacity", "Clipping", "Visibility"]);
  });

  it("shows a stored value in the row that writes it only, for every engine component", () => {
    const wrong: string[] = [];
    for (const classId of ENGINE_COMPONENT_CLASS_IDS) for (const world of ["2d", "3d"] as const) {
      const rowsOf = (properties: Record<string, unknown>, update: ComponentPropertyUpdate = () => {}) =>
        componentPropertyRows("actor", { id: "part", classId, parentId: null, properties }, update,
          { sortingLayers: ["Default"], collisionLayers: ["Default"], assetLabel: () => undefined, physicsWorld: world, viewportMode: world, onPickAsset: () => {} });
      const stored: Record<string, unknown> = {};
      const before = rowsOf({}, (property, value, also) => Object.assign(stored, value === undefined ? {} : { [property]: value }, also));
      for (const row of before) (row as { onChange?: (value: unknown) => void }).onChange?.((row as { value?: unknown }).value);
      const known = new Set(before.map((row) => row.id));
      const ids = rowsOf({ visibility: "visible", ...stored }).map((row) => row.id);
      // Only a 2D component has a Visibility.
      wrong.push(...ids.filter((id, index) => ids.indexOf(id) !== index || (!known.has(id) && id !== "actor-part-visibility")).map((id) => `${classId} ${world}: ${id}`));
    }
    expect(wrong).toEqual([]);
  });

  it("ends a 2D component's own rows with a Visibility dropdown that stores the state, omitted at Visible", () => {
    const writes: Array<[string, unknown]> = [];
    const rows = componentPropertyRows("actor", { id: "label", classId: "2DTextComponent", properties: { visibility: "hidden" } }, (key, value) => writes.push([key, value]), { sortingLayers: ["Default"], collisionLayers: ["Default"], assetLabel: () => undefined, physicsWorld: "2d", onPickAsset: () => {} });
    const row = rows.at(-1)!;
    expect(row).toMatchObject({ kind: "enum", id: "actor-label-visibility", label: "Visibility", value: "hidden", defaultValue: "visible" });
    if (row.kind !== "enum") throw new Error("expected an enum row");
    expect(row.options.map((option) => option.label)).toEqual(["Visible", "Collapsed", "Hidden", "Not Hit-Testable (Self and All Children)", "Not Hit-Testable (Self Only)"]);
    row.onChange("selfHitTestInvisible");
    row.onChange("visible");
    expect(writes).toEqual([["visibility", "selfHitTestInvisible"], ["visibility", undefined]]);
    // A 3D component keeps no Visibility row.
    expect(componentPropertyRows("actor", { id: "mesh", classId: "MeshComponent", properties: {} }, () => {}, { sortingLayers: ["Default"], collisionLayers: ["Default"], assetLabel: () => undefined, physicsWorld: "3d", onPickAsset: () => {} })
      .some((entry) => entry.label === "Visibility")).toBe(false);
  });
});

describe("component row Reset defaults", () => {
  /** Row kinds that never offer Reset: a read-only fact, and a host control that supplies its own. */
  const NO_RESET_KINDS = new Set(["info", "custom"]);
  const engineClassIds: readonly string[] = ENGINE_COMPONENT_CLASS_IDS;

  it("gives every editable row of a freshly added engine component a Reset target equal to the value it starts with", () => {
    const missing = new Set<string>();
    const differs = new Set<string>();
    // Both physics worlds: some rows exist only in one (2D Sprite Collision, 3D Affects Navigation).
    for (const physicsWorld of ["3d", "2d"] as const) {
      for (const classId of engineClassIds) {
        const { rows } = rowsFor({ id: "c", classId, properties: defaultPropertiesFor(classId, physicsWorld) }, { physicsWorld });
        for (const row of rows) {
          if (NO_RESET_KINDS.has(row.kind) || row.disabled) continue;
          const defaultValue = (row as { defaultValue?: unknown }).defaultValue;
          if (defaultValue === undefined) missing.add(`${classId} ${row.label}`);
          else if (JSON.stringify(defaultValue) !== JSON.stringify(row.value)) differs.add(`${classId} ${row.label}: ${JSON.stringify(row.value)} vs ${JSON.stringify(defaultValue)}`);
        }
      }
    }
    // A new 2D Button or 2D Panel starts sized to its content; Reset returns Size to Content to the engine's Off.
    expect([...differs]).toEqual([
      "2DButtonComponent Size to Content: true vs false",
      "2DPanelComponent Size to Content: true vs false",
    ]);
    // No single default: a path's points and their count, and a Landscape's Size, whose Reset would stretch its sculpted terrain.
    expect([...missing]).toEqual([
      "LandscapeComponent Size",
      "SplineComponent Path Point Count",
      "SplineComponent Path Point 1",
      "SplineComponent Path Point 2",
      "WaterRiverComponent Path Point Count",
      "WaterRiverComponent Path Point 1",
      "WaterRiverComponent Path Point 2",
    ]);
  });
});

describe("component row Reset after a change", () => {
  // Rows the testers saw without Reset, changed away from their documented defaults (docs/components/*.md).
  const cases: Array<{ classId: string; changed: Record<string, unknown>; label: string; key: string; reset: unknown }> = [
    { classId: "ColliderComponent", changed: { friction: 0.9 }, label: "Friction", key: "friction", reset: 0.5 },
    { classId: "ColliderComponent", changed: { restitution: 0.7 }, label: "Restitution", key: "restitution", reset: 0 },
    { classId: "RigidBodyComponent", changed: { gravityScale: 3 }, label: "Gravity Scale", key: "gravityScale", reset: 1 },
    { classId: "RigidBodyComponent", changed: { motionType: "kinematic" }, label: "Motion Type", key: "motionType", reset: "dynamic" },
    { classId: "LightComponent", changed: { castShadows: true }, label: "Cast Shadows", key: "castShadows", reset: false },
    { classId: "LightComponent", changed: { intensity: 4 }, label: "Intensity", key: "intensity", reset: 1 },
    { classId: "MeshComponent", changed: { castShadows: false }, label: "Cast Shadows", key: "castShadows", reset: true },
    { classId: "MeshComponent", changed: { receiveShadows: false }, label: "Receive Shadows", key: "receiveShadows", reset: true },
    { classId: "CameraComponent", changed: { projectionMode: "orthographic" }, label: "Projection Mode", key: "projectionMode", reset: "perspective" },
  ];

  it.each(cases)("$classId $label Resets to its default", ({ classId, changed, label, key, reset }) => {
    const { rows, update } = rowsFor({ id: "c", classId, properties: { ...defaultPropertiesFor(classId), ...changed } });
    const row = rows.find((entry) => entry.label === label)!;
    expect((row as { defaultValue?: unknown }).defaultValue).toEqual(reset);
    ((row as { onChange: (value: unknown) => void }).onChange)(reset);
    expect(update).toHaveBeenCalledWith(key, reset);
  });
});

describe("centimetre limits on water, Cable and Render Target Capture rows", () => {
  const numberRow = (classId: string, label: string, properties: Record<string, unknown> = defaultPropertiesFor(classId)) => {
    const { rows } = rowsFor({ id: "c", classId, properties, parentId: null } as unknown as SerializedComponent);
    const row = rows.find((each) => each.label === label);
    if (row?.kind !== "number") throw new Error(`no number row ${label} on ${classId}`);
    return row;
  };

  // The schema clamps (normalizeWaterBody, normalizeWaterRemoval, parseCableProperties, Render Target Capture), in centimetres.
  it.each([
    ["WaterLakeComponent", "Width", 10, 1_000_000],
    ["WaterLakeComponent", "Length", 10, 1_000_000],
    ["WaterLakeComponent", "Depth", 1, 1_000_000],
    ["WaterRiverComponent", "Flow Speed", -10_000, 10_000],
    ["WaterRemovalVolumeComponent", "Width", 1, 1_000_000],
    ["CableComponent", "Cable Length", 1, 1_000_000],
    ["CableComponent", "Cable Width", 0.1, 1000],
    ["CableComponent", "Sleep Threshold", 0, 100],
    ["RenderTargetCaptureComponent", "Near Clip", 0.1, 99_999_900],
    ["RenderTargetCaptureComponent", "Far Clip", 0.2, 100_000_000],
  ])("%s %s spans %d to %d", (classId, label, min, max) => {
    const row = numberRow(classId, label);
    expect([row.min, row.max]).toEqual([min, max]);
  });

  it.each([
    ["WaterOceanComponent", "Width", 25_600],
    ["WaterOceanComponent", "Depth", 100_000],
    ["WaterRiverComponent", "Flow Speed", 150],
  ])("%s's default %s of %d lies inside its row", (classId, label, value) => {
    const row = numberRow(classId, label);
    expect(row.value).toBe(value);
    expect(value).toBeLessThanOrEqual(row.max!);
  });

  it("keeps a typed Cable Length past a metre-sized limit", () => {
    const { rows, update } = rowsFor({ id: "c", classId: "CableComponent", properties: defaultPropertiesFor("CableComponent"), parentId: null } as unknown as SerializedComponent);
    const row = rows.find((each) => each.label === "Cable Length") as { onChange: (value: number) => void };
    row.onChange(25_000);
    expect(update).toHaveBeenCalledWith("cableLength", 25_000);
  });

  it("resets a Water Removal Volume's size to 400 cm and never calls it metres", () => {
    for (const label of ["Width", "Height", "Length"]) {
      const row = numberRow("WaterRemovalVolumeComponent", label);
      expect(row.defaultValue).toBe(400);
      expect(row.description ?? "").not.toMatch(/metre/i);
    }
  });

  it.each([
    ["LandscapeComponent", "Cells"],
    ["SplineComponent", "Path Point Count"],
    ["DeformerComponent", "Resolution"],
  ])("applies a %s's %s only when its edit ends, since a value on the way would drop terrain, points or offsets", (classId, label) => {
    const { rows } = rowsFor({ id: "c", classId, properties: { ...defaultPropertiesFor(classId) } });
    expect(rows.find((row) => row.label === label)).toMatchObject({ commitOnEnd: true });
  });
});

describe("Movement Collider row", () => {
  const capsule = (id: string, extra: Partial<SerializedComponent> = {}): SerializedComponent =>
    ({ id, classId: "ColliderComponent", properties: { shape: { kind: "capsule", radius: 50, halfHeight: 85 } }, ...extra });
  const box: SerializedComponent = { id: "box", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 1, y: 1, z: 1 } } } };
  const movement = (colliderComponentId: string | null): SerializedComponent =>
    ({ id: "move", classId: "MovementComponent", properties: { colliderComponentId } });
  const rows = (component: SerializedComponent, siblings: SerializedComponent[]) =>
    rowsFor(component, { physicsWorld: "3d", actorComponents: () => [...siblings, component] });
  const colliderRow = (list: PropertyRow[]) => list.find((row) => row.label === "Collider") as Extract<PropertyRow, { kind: "enum" }>;
  const labels = (list: PropertyRow[]) => list.map((row) => row.label);

  it("offers None and the actor's capsule Colliders, never another shape, and keeps Radius and Height while None is chosen", () => {
    const { rows: list } = rows(movement(null), [box, capsule("body", { name: "Body" }), capsule("a"), capsule("b")]);
    expect(colliderRow(list)).toMatchObject({ value: "", error: undefined });
    expect(colliderRow(list).options).toEqual([
      { value: "", label: "None" },
      { value: "body", label: "Body (Collider)" },
      { value: "a", label: "Collider 1" },
      { value: "b", label: "Collider 2" },
    ]);
    expect(labels(list)).toEqual(expect.arrayContaining(["Radius", "Height"]));
  });

  it("hides Radius and Height while a capsule Collider is chosen, by its own id or its Class component's", () => {
    for (const [stored, sibling] of [["body", capsule("body")], ["class-body", capsule("instance-body", { sourceId: "class-body" })]] as const) {
      const { rows: list } = rows(movement(stored), [sibling]);
      expect(colliderRow(list)).toMatchObject({ value: sibling.id, error: undefined });
      expect(labels(list)).not.toContain("Radius");
      expect(labels(list)).not.toContain("Height");
      expect(labels(list)).toContain("Max Slope Angle");
    }
  });

  it("stores the chosen Collider's id, and null for None", () => {
    const { rows: list, update } = rows(movement(null), [capsule("body")]);
    colliderRow(list).onChange("body");
    colliderRow(list).onChange("");
    expect(update.mock.calls).toEqual([["colliderComponentId", "body"], ["colliderComponentId", null]]);
  });

  it("shows a Collider that is gone, or no longer a capsule, as missing with Radius and Height back", () => {
    for (const siblings of [[], [{ ...box, id: "body" }]]) {
      const { rows: list } = rows(movement("body"), siblings);
      expect(colliderRow(list).value).toBe("body");
      expect(colliderRow(list).options.at(-1)).toEqual({ value: "body", label: "Missing Collider" });
      expect(colliderRow(list).error).toMatch(/missing or is no capsule/);
      expect(labels(list)).toEqual(expect.arrayContaining(["Radius", "Height"]));
    }
  });
});
