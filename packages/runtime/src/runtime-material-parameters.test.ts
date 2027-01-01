import { describe, expect, it } from "vitest";
import { createActor, createMeshComponent, type MaterialParameterCatalog } from "@haptic/core";
import { ClassRegistry, MaterialObject, World, createActorFromSerialized } from "@haptic/object-model";
import { RuntimeMaterialParameters } from "./runtime-material-parameters";

const catalog: MaterialParameterCatalog = { surface: { domain: "surface", planHash: "surface-plan", parameters: {
  Gain: { kind: "float", value: 1 }, Tint: { kind: "color", value: [1, 1, 1, 1] }, Image: { kind: "texture", textureAssetGuid: null },
} } };

function fixture() {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const mesh = createMeshComponent("mesh");
  mesh.properties.materialGuid = "surface";
  mesh.materialInstance = { materialGuid: "surface", parameters: { Gain: { kind: "float", value: 0.25 } } };
  const actor = createActorFromSerialized(world, createActor("actor", "Actor", { components: [mesh] }))!;
  return { world, actor, component: actor.components[0]!, material: actor.components[0]!.getVariable("materialObject") as MaterialObject };
}

describe("RuntimeMaterialParameters authoring boundary", () => {
  it("loads and captures private values while a sibling and source asset retain their defaults", () => {
    const { actor, component, material } = fixture();
    const sibling = fixture().component;
    sibling.materialInstance = undefined;
    const parameters = new RuntimeMaterialParameters(catalog, ["texture"]);
    expect(parameters.get(material, "Gain", "float")).toEqual({ kind: "float", value: 0.25 });
    parameters.set(material, "Tint", { kind: "color", value: [0, 1, 0, 1] });
    parameters.set(material, "Image", { kind: "texture", textureAssetGuid: "texture" });
    const captured = parameters.captureOverrides(material)!;
    expect(captured).toEqual({ Gain: { kind: "float", value: 0.25 }, Tint: { kind: "color", value: [0, 1, 0, 1] }, Image: { kind: "texture", textureAssetGuid: "texture" } });
    expect(parameters.captureOverrides(sibling.getVariable("materialObject") as MaterialObject)).toEqual({});
    expect(catalog.surface!.parameters.Gain).toEqual({ kind: "float", value: 1 });
    captured.Gain = { kind: "float", value: 10 };
    expect(parameters.get(material, "Gain", "float")).toEqual({ kind: "float", value: 0.25 });
    expect(component.materialInstance!.parameters).toEqual({ Gain: { kind: "float", value: 0.25 } });
    actor.destroyed = true;
    expect(parameters.captureOverrides(material)).toBeNull();
  });

  it("validates the entire seed before applying and forgets authored values after reassignment", () => {
    const { component, material } = fixture();
    const parameters = new RuntimeMaterialParameters(catalog, ["texture"]);
    expect(parameters.seed(material, { Gain: { kind: "float", value: 0.75 }, Image: { kind: "texture", textureAssetGuid: "missing" } })).toBe(false);
    expect(parameters.get(material, "Gain", "float")).toEqual({ kind: "float", value: 0.25 });
    expect(parameters.seed(material, { Gain: { kind: "float", value: 0.75 }, Image: { kind: "texture", textureAssetGuid: "texture" } })).toBe(true);
    expect(parameters.resetValue(material, "Gain", "float")).toEqual({ kind: "float", value: 0.75 });
    const saved = parameters.captureOverrides(material)!;
    const recreated = fixture().material;
    const next = new RuntimeMaterialParameters(catalog, ["texture"]);
    expect(next.seed(recreated, saved)).toBe(true);
    expect(next.captureOverrides(recreated)).toEqual(saved);
    component.setVariable("materialGuid", null);
    component.setVariable("materialGuid", "surface");
    expect(parameters.captureOverrides(material)).toBeNull();
    expect(parameters.captureOverrides(component.getVariable("materialObject") as MaterialObject)).toEqual({});
  });

  it("keeps a cube and a picture apart: in what it starts with, takes, captures and resets", () => {
    const glass: MaterialParameterCatalog = { surface: { ...catalog.surface!, cubeParameters: ["Sky"],
      parameters: { ...catalog.surface!.parameters, Sky: { kind: "texture", textureAssetGuid: "day" }, Image: { kind: "texture", textureAssetGuid: "wood" } } } };
    const { component, material } = fixture();
    component.materialInstance = { materialGuid: "surface", parameters: { Sky: { kind: "texture", textureAssetGuid: "night" }, Image: { kind: "texture", textureAssetGuid: "night" } } };
    const parameters = new RuntimeMaterialParameters(glass, ["wood"], ["day", "night"]);
    const values = () => ["Sky", "Image"].map((name) => parameters.get(material, name, "texture")?.kind === "texture" && (parameters.get(material, name, "texture") as { textureAssetGuid: string }).textureAssetGuid);
    expect(values()).toEqual(["night", "wood"]);
    expect([parameters.takesCube(material, "Sky"), parameters.takesCube(material, "Image"), parameters.takesCube(material, "Gone")]).toEqual([true, false, false]);
    for (const [name, guid] of [["Sky", "wood"], ["Image", "day"]] as const) {
      expect(parameters.refusedTextureKind(material, name, guid)).toContain(guid);
      expect(parameters.set(material, name, { kind: "texture", textureAssetGuid: guid })).toBe(false);
    }
    expect(values()).toEqual(["night", "wood"]);
    // A Texture that is not loaded is no wrong kind.
    expect(parameters.refusedTextureKind(material, "Sky", "gone")).toBeNull();
    expect(parameters.captureOverrides(material)).toEqual({ Sky: { kind: "texture", textureAssetGuid: "night" } });
    expect(parameters.seed(material, { Sky: { kind: "texture", textureAssetGuid: "wood" } })).toBe(false);
    expect(parameters.seed(material, { Sky: { kind: "texture", textureAssetGuid: "day" } })).toBe(true);
    expect(parameters.resetValue(material, "Sky", "texture")).toEqual({ kind: "texture", textureAssetGuid: "day" });
    expect(parameters.set(material, "Sky", { kind: "texture", textureAssetGuid: null })).toBe(true);
  });

  it("keeps session values for an unchanged definition and rebuilds a changed one from the replacement catalog", () => {
    const { material } = fixture();
    const sibling = fixture().component;
    sibling.materialInstance = undefined;
    const other = sibling.getVariable("materialObject") as MaterialObject;
    const parameters = new RuntimeMaterialParameters(catalog, ["texture"]);
    parameters.set(material, "Tint", { kind: "color", value: [0, 1, 0, 1] });
    parameters.set(other, "Tint", { kind: "color", value: [0, 0, 1, 1] });
    const before = parameters.revision(other);

    parameters.replaceCatalog(structuredClone(catalog), ["texture"]);
    expect(parameters.get(material, "Tint", "color")).toEqual({ kind: "color", value: [0, 1, 0, 1] });

    const changed: MaterialParameterCatalog = { surface: { ...catalog.surface!, parameters: {
      ...catalog.surface!.parameters, Tint: { kind: "color", value: [1, 0, 0, 1] }, Gain: { kind: "float", value: 2 },
    } } };
    parameters.replaceCatalog(changed, ["texture"]);
    expect(parameters.get(other, "Tint", "color")).toEqual({ kind: "color", value: [1, 0, 0, 1] });
    expect(parameters.resetValue(other, "Gain", "float")).toEqual({ kind: "float", value: 2 });
    expect(parameters.revision(other)).toBeGreaterThan(before);
    // The authored instance override still applies over the new defaults.
    expect(parameters.get(material, "Gain", "float")).toEqual({ kind: "float", value: 0.25 });
    expect(parameters.get(material, "Tint", "color")).toEqual({ kind: "color", value: [1, 0, 0, 1] });
  });
});
