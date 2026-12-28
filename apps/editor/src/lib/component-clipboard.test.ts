import { describe, expect, it } from "vitest";
import { identitySerializedTransform, updateDeformerProperties, type SerializedComponent } from "@haptic/core";
import { copyComponentData, pasteComponentData } from "./component-clipboard";
import { patchInspectorComponentProperty } from "./mesh-material-properties";

const tint = { materialGuid: "mat-a", parameters: { Tint: { kind: "color" as const, value: [1, 0, 0, 1] as [number, number, number, number] } } };

describe("pasteComponentData", () => {
  const target: SerializedComponent = {
    id: "title",
    classId: "2DRichTextComponent",
    name: "Title",
    category: "Labels",
    parentId: "panel",
    sourceId: "prefab-title",
    overrideKeys: ["text"],
    transform: { ...identitySerializedTransform(), position: [1, 2, 3] },
    properties: { text: "Old", fontSize: 12, wrap: true, layoutSlot: { padding: [1, 1, 1, 1] } },
  };

  it("replaces the properties and Material Instance and keeps the target's identity, place and overrides", () => {
    const copied = copyComponentData({
      classId: "2DRichTextComponent",
      properties: { text: "<b>New</b>", fontSize: 24, layoutSlot: { padding: [9, 9, 9, 9] } },
      materialInstance: tint,
    });
    const pasted = pasteComponentData(target, copied);
    expect(pasted).toEqual({
      ...target,
      // `wrap` is not in the copy, so it is gone; the slot stays the target's.
      properties: { text: "<b>New</b>", fontSize: 24, layoutSlot: { padding: [1, 1, 1, 1] } },
      materialInstance: tint,
    });
    expect(pasteComponentData(pasted, copyComponentData({ classId: "2DRichTextComponent", properties: {} })))
      .not.toHaveProperty("materialInstance");
  });

  it("replaces the target's Class variable values with the copy's, and clears them when the copy has none", () => {
    const gauge: SerializedComponent = { id: "health", classId: "Gauge", properties: {}, variables: { "member-max": 1, "member-min": 0 } };
    const pasted = pasteComponentData(gauge, copyComponentData({ classId: "Gauge", properties: {}, variables: { "member-max": 250 } }));
    expect(pasted.variables).toEqual({ "member-max": 250 });
    expect(pasteComponentData(pasted, copyComponentData({ classId: "Gauge", properties: {} }))).not.toHaveProperty("variables");
  });

  it("keeps the actors the target's Object variables hold: the copy's belong to the Scene it came from", () => {
    const actor = (actorId: string) => ({ $sceneValue: "reference", actorId });
    const turret: SerializedComponent = { id: "turret", classId: "Turret", properties: {}, variables: { aim: actor("here"), speed: 1 } };
    const copied = copyComponentData({ classId: "Turret", properties: {}, variables: { aim: actor("there"), allies: [actor("there")], speed: 4 } });
    expect(pasteComponentData(turret, copied).variables).toEqual({ aim: actor("here"), speed: 4 });
  });

  it("keeps no slot the target never had, and leaves a component of another class unchanged", () => {
    const unslotted = { ...target, properties: { text: "Old" } };
    expect(pasteComponentData(unslotted, { classId: "2DRichTextComponent", properties: { text: "New", layoutSlot: { padding: [2, 2, 2, 2] } } }).properties)
      .toEqual({ text: "New" });
    expect(pasteComponentData(target, { classId: "2DTextComponent", properties: { text: "New" } })).toBe(target);
  });

  it("keeps what the Layout section shows on the target and pastes the own section, a layout box's Clipping included", () => {
    const limits = { minWidth: 2 };
    const container = { paddingLeft: 1, clipping: "clip" };
    const panel = { id: "p", classId: "2DPanelComponent", properties: { source: "texture", layoutSlot: { size: "fill" }, layoutSize: limits, layoutContainer: container } };
    expect(pasteComponentData(panel, { classId: "2DPanelComponent", properties: {
      source: "material", layoutSlot: { size: "auto" }, layoutSize: { maxWidth: 9 }, layoutContainer: { sizeToContent: true },
    } }).properties).toEqual({ source: "material", layoutSlot: { size: "fill" }, layoutSize: limits, layoutContainer: container });
    const box = { id: "b", classId: "2DVerticalBoxComponent", properties: { gap: 1, layoutSize: limits, layoutContainer: { clipping: "clip" } } };
    expect(pasteComponentData(box, { classId: "2DVerticalBoxComponent", properties: { gap: 4, layoutSize: { maxWidth: 9 }, layoutContainer: { clipping: "overflow" } } }).properties)
      .toEqual({ gap: 4, layoutSize: limits, layoutContainer: { clipping: "overflow" } });
  });

  it.each([
    ["Cable", "CableComponent", { targetActorId: "hook", targetComponentId: "hook-mesh", length: 2 }, { targetActorId: "other", targetComponentId: null, length: 5 }, { targetActorId: "hook", targetComponentId: "hook-mesh", length: 5 }],
    ["Physics Constraint", "PhysicsConstraintComponent", { targetActorId: "door", kind: "hinge" }, { targetActorId: "wall", kind: "fixed" }, { targetActorId: "door", kind: "fixed" }],
    ["2D Button focus", "2DButtonComponent", { focusUp: "a", focusLeft: "b", label: "Old" }, { focusUp: "x", focusDown: "y", label: "New" }, { focusUp: "a", focusLeft: "b", label: "New" }],
    ["Render Target Capture", "RenderTargetCaptureComponent", { actorIds: ["hero"], captureOnlyActors: true }, { actorIds: ["villain"], captureOnlyActors: false }, { actorIds: ["hero"], captureOnlyActors: false }],
    ["Scene Streaming", "SceneStreamingComponent", { sceneGuid: "cave", sceneName: "Cave", loadDistance: 5 }, { sceneGuid: "forest", sceneName: "Forest", loadDistance: 9 }, { sceneGuid: "cave", sceneName: "Cave", loadDistance: 9 }],
    ["Water Buoyancy", "WaterBuoyancyComponent", { waterActorId: "lake", drag: 1 }, { waterActorId: "sea", drag: 3 }, { waterActorId: "lake", drag: 3 }],
  ])("keeps the %s references the target holds", (_label, classId, own, copied, expected) => {
    const pasted = pasteComponentData({ id: "c", classId, properties: own }, { classId, properties: copied });
    expect(pasted.properties).toEqual(expected);
  });

  it("leaves a Deformer's cage as editing its fields by hand to the copy's values writes it", () => {
    const source = updateDeformerProperties({ resolution: [3, 3, 3], strength: 0.5, targetMeshComponentId: "source-mesh" }, "offsets", Array(81).fill(0.25));
    const target: SerializedComponent = { id: "cage", classId: "DeformerComponent", properties: { ...updateDeformerProperties({}, "targetMeshComponentId", "own-mesh") } };
    let byHand = target;
    for (const [key, value] of Object.entries(source)) {
      if (key === "targetMeshComponentId") continue;
      byHand = { ...byHand, properties: patchInspectorComponentProperty(byHand, key, value) };
    }
    const pasted = pasteComponentData(target, copyComponentData({ classId: "DeformerComponent", properties: { ...source } }));
    expect(pasted.properties).toEqual(byHand.properties);
    expect(pasted.properties.targetMeshComponentId).toBe("own-mesh");
    expect((pasted.properties.offsets as number[]).every((offset) => offset === 0.25)).toBe(true);
  });

  it("copies a Mesh's material choice as the material picker writes it", () => {
    const mesh: SerializedComponent = { id: "m", classId: "MeshComponent", properties: { meshKind: "box", materialGuid: "mat-a" } };
    const none = { ...mesh, properties: patchInspectorComponentProperty(mesh, "materialGuid", null) };
    expect(none.properties).toEqual({ meshKind: "box", materialGuid: null, materialSource: "override" });
    expect(pasteComponentData(mesh, copyComponentData(none)).properties).toEqual(none.properties);
    // And back: a pasted material drops the None marker, as picking it does.
    expect(pasteComponentData(none, copyComponentData(mesh)).properties).toEqual(patchInspectorComponentProperty(none, "materialGuid", "mat-a"));
  });

  it("copies Skybox faces as editing each face writes them", () => {
    const sky: SerializedComponent = { id: "s", classId: "SkyboxComponent", properties: {} };
    const faced = { ...sky, properties: patchInspectorComponentProperty(sky, "faces.px", " tex-px ") };
    expect(pasteComponentData(sky, copyComponentData(faced)).properties).toEqual(faced.properties);
  });
});

describe("copyComponentData", () => {
  it("is a snapshot the component's later edits do not reach", () => {
    const properties = { options: ["A"] };
    const copied = copyComponentData({ classId: "2DDropdownComponent", properties });
    properties.options.push("B");
    expect(copied).toEqual({ classId: "2DDropdownComponent", properties: { options: ["A"] } });
  });
});
