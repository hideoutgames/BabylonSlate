import { describe, expect, it } from "vitest";
import type { MaterialParameterValue } from "@haptic/core";
import { createDefaultMaterialDocument, createDefaultMaterialInstanceDocument, materialGraphParameters } from "@haptic/shader-graph";
import { materialInstanceOverrideDiagnostics, materialInstanceParameterRows, materialInstanceParameters, setMaterialInstanceOverride, unusedMaterialInstanceOverrides } from "./material-instance-rows";

describe("material instance overrides", () => {
  it("clears an override when it is set back to the inherited value", () => {
    const inherited = { kind: "float", value: 0.5 } as const;
    const base = createDefaultMaterialInstanceDocument("Rock", "root");
    const overridden = setMaterialInstanceOverride(base, "Roughness", { kind: "float", value: 0.9 }, inherited);
    expect(overridden.overrides.Roughness).toEqual({ kind: "float", value: 0.9 });
    expect(setMaterialInstanceOverride(overridden, "Roughness", { kind: "float", value: 0.5 }, inherited).overrides).toEqual({});
    expect(setMaterialInstanceOverride(overridden, "Roughness", null, inherited).overrides).toEqual({});
  });

  it("reports overrides the root no longer exposes with the same kind", () => {
    const document = {
      ...createDefaultMaterialInstanceDocument("Rock", "root"),
      overrides: {
        Tint: { kind: "float", value: 1 },
        Roughness: { kind: "float", value: 0.2 },
        Gone: { kind: "float", value: 0 },
      },
    } as ReturnType<typeof createDefaultMaterialInstanceDocument>;
    expect(unusedMaterialInstanceOverrides(document, [
      { name: "Tint", inherited: { kind: "color", value: [1, 1, 1, 1] } },
      { name: "Roughness", inherited: { kind: "float", value: 0.5 } },
    ], [])).toEqual(["Gone", "Tint"]);
  });

  it("warns in Compiler Results about each override the Instance's \"Unused overrides\" list names", () => {
    const document = {
      ...createDefaultMaterialInstanceDocument("Rock", "root"),
      overrides: {
        Tint: { kind: "float", value: 1 },
        Albedo: { kind: "vec3", value: [1, 0, 0] },
        Roughness: { kind: "float", value: 0.2 },
        Gone: { kind: "texture", textureAssetGuid: "tex" },
      },
    } as ReturnType<typeof createDefaultMaterialInstanceDocument>;
    const parameters: Array<{ name: string; inherited: MaterialParameterValue }> = [
      { name: "Tint", inherited: { kind: "color", value: [1, 1, 1, 1] } },
      { name: "Albedo", inherited: { kind: "texture", textureAssetGuid: null } },
      { name: "Roughness", inherited: { kind: "float", value: 0.5 } },
    ];
    const rows = materialInstanceOverrideDiagnostics(document, parameters, []);
    expect(rows.map((row) => [row.severity, row.message])).toEqual([
      ["warning", "Override \"Albedo\" is a Vector3, but the parent Material's \"Albedo\" parameter is a Texture, so it is not used."],
      ["warning", "Override \"Gone\" names no parameter of the parent Material, so it is not used."],
      ["warning", "Override \"Tint\" is a Float, but the parent Material's \"Tint\" parameter is a Color, so it is not used."],
    ]);
    expect(rows.map((row) => row.message.match(/"([^"]+)"/)![1])).toEqual(unusedMaterialInstanceOverrides(document, parameters, []));
  });

  it("edits Vector2 and Vector3 parameters as vector rows of their width", () => {
    const document = { ...createDefaultMaterialInstanceDocument("Rock", "root"), overrides: { Tiling: { kind: "vec2", value: [3, 3] } } } as
      ReturnType<typeof createDefaultMaterialInstanceDocument>;
    const commits: ReturnType<typeof createDefaultMaterialInstanceDocument>[] = [];
    const keys: (string | undefined)[] = [];
    const rows = materialInstanceParameterRows(document, [
      { name: "Tiling", inherited: { kind: "vec2", value: [1, 1] } },
      { name: "Glow", inherited: { kind: "vec3", value: [0, 0.5, 1] } },
    ], { commit: (next, mergeKey) => { commits.push(next); keys.push(mergeKey); }, textureIdentity: () => ({}) as never, onPickTexture: () => undefined });
    const [tiling, glow] = rows as Array<Extract<(typeof rows)[number], { kind: "vector3" }>>;
    expect([tiling!.kind, tiling!.axes, tiling!.value, tiling!.overridden]).toEqual(["vector3", ["X", "Y"], [3, 3, 0], true]);
    expect([glow!.axes, glow!.value, glow!.inherits, glow!.overridden]).toEqual([undefined, [0, 0.5, 1], true, false]);
    expect(rows.map((row) => row.status)).toEqual([undefined, undefined]);
    glow!.onChange([1, 2, 3]);
    tiling!.onChange([1, 1, 0]);
    expect(commits[0]!.overrides.Glow).toEqual({ kind: "vec3", value: [1, 2, 3] });
    // Back to the inherited value clears the override.
    expect(commits[1]!.overrides).toEqual({});
    tiling!.onReset!();
    expect(commits[2]!.overrides).toEqual({});
    // Escape in a row that followed its parent resets it, in the Undo step its typing made.
    expect(keys[1]).toBeTruthy();
    expect(keys[2]).toBe(keys[1]);
  });

  /** A root whose Static Switch Parameter "Wet" takes Gloss when it is on, and Dust when it is off. */
  function switchedRoot(wet: boolean, switched = true) {
    const doc = createDefaultMaterialDocument("Rock"), position = { x: 0, y: 0 };
    doc.nodes.push(
      { id: "wet", type: "param.staticSwitch", position, properties: { name: "Wet", value: wet } },
      { id: "gloss", type: "param.float", position, properties: { name: "Gloss", value: [0.1] } },
      { id: "dust", type: "param.float", position, properties: { name: "Dust", value: [0.9] } },
    );
    if (switched) doc.edges.push(
      { id: "true", sourceNodeId: "gloss", sourcePinId: "out", targetNodeId: "wet", targetPinId: "whenTrue" },
      { id: "false", sourceNodeId: "dust", sourcePinId: "out", targetNodeId: "wet", targetPinId: "whenFalse" },
      { id: "out", sourceNodeId: "wet", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" },
    );
    return doc;
  }

  it("offers a Static Switch as a check box that follows its parent, and the parameters of the branch it takes", () => {
    const document = { ...createDefaultMaterialInstanceDocument("Wet Rock", "root"), overrides: { Wet: { kind: "staticSwitch", value: true } } } as
      ReturnType<typeof createDefaultMaterialInstanceDocument>;
    const root = switchedRoot(false), exposed = materialGraphParameters(switchedRoot(true), {})!;
    const { parameters } = materialInstanceParameters(root, exposed, {});
    expect(parameters).toEqual([{ name: "Wet", inherited: { kind: "staticSwitch", value: false } }, { name: "Gloss", inherited: { kind: "float", value: 0.1 } }]);
    // What a parent Instance set is what this one inherits.
    expect(materialInstanceParameters(root, exposed, { Wet: { kind: "staticSwitch", value: true } }).parameters[0]!.inherited).toEqual({ kind: "staticSwitch", value: true });
    const commits: ReturnType<typeof createDefaultMaterialInstanceDocument>[] = [];
    const [wet] = materialInstanceParameterRows(document, parameters,
      { commit: (next) => { commits.push(next); }, textureIdentity: () => ({}) as never, onPickTexture: () => undefined }) as Array<Extract<ReturnType<typeof materialInstanceParameterRows>[number], { kind: "boolean" }>>;
    expect([wet!.kind, wet!.label, wet!.value, wet!.overridden]).toEqual(["boolean", "Wet", true, true]);
    wet!.onChange(false);
    expect(commits[0]!.overrides).toEqual({});
  });

  it("tells a Cube Texture Parameter, whose picker offers cubes, from a Texture Parameter, as both hold a Texture", () => {
    const root = createDefaultMaterialDocument("Glass"), position = { x: 0, y: 0 };
    root.nodes.push({ id: "sky", type: "param.textureCube", position, properties: { name: "Sky", textureGuid: "day" } }, { id: "cube", type: "texture.sampleCube", position, properties: { "default:direction": [0, 1, 0] } },
      { id: "dirt", type: "param.texture", position, properties: { name: "Dirt", textureGuid: null } }, { id: "read", type: "texture.sample", position, properties: {} }, { id: "sum", type: "math.add", position, properties: {} });
    root.edges.push({ id: "a", sourceNodeId: "sky", sourcePinId: "out", targetNodeId: "cube", targetPinId: "texture" }, { id: "b", sourceNodeId: "dirt", sourcePinId: "out", targetNodeId: "read", targetPinId: "texture" },
      { id: "c", sourceNodeId: "cube", sourcePinId: "rgb", targetNodeId: "sum", targetPinId: "a" }, { id: "d", sourceNodeId: "read", sourcePinId: "rgb", targetNodeId: "sum", targetPinId: "b" }, { id: "e", sourceNodeId: "sum", sourcePinId: "out", targetNodeId: "output", targetPinId: "emissive" });
    const { parameters } = materialInstanceParameters(root, materialGraphParameters(root, {})!, {});
    expect(Object.fromEntries(parameters.map(({ name, cube }) => [name, cube === true]))).toEqual({ Sky: true, Dirt: false });
    const document = { ...createDefaultMaterialInstanceDocument("Night Glass", "root"), overrides: { Sky: { kind: "texture", textureAssetGuid: "night" } } } as ReturnType<typeof createDefaultMaterialInstanceDocument>;
    const picked: [string, boolean][] = [];
    const rows = materialInstanceParameterRows(document, parameters, { commit: () => undefined, textureIdentity: () => ({}) as never, onPickTexture: (name, cube) => { picked.push([name, cube]); } });
    for (const row of rows) if (row.kind === "asset") row.onPick!();
    expect(picked.sort()).toEqual([["Dirt", false], ["Sky", true]]);
    expect(materialInstanceOverrideDiagnostics(document, parameters, [])).toEqual([]);
  });

  it("keeps an override waiting while a switch leaves its parameter out, and calls it unused once nothing can bring it back", () => {
    const document = { ...createDefaultMaterialInstanceDocument("Dry Rock", "root"), overrides: {
      Gloss: { kind: "float", value: 0.3 }, Dust: { kind: "float", value: 0.4 }, Gone: { kind: "float", value: 1 },
    } } as ReturnType<typeof createDefaultMaterialInstanceDocument>;
    const unused = (root: ReturnType<typeof switchedRoot>, overrides = document.overrides) => {
      const { parameters, hidden } = materialInstanceParameters(root, materialGraphParameters(root, {})!, {});
      return materialInstanceOverrideDiagnostics({ ...document, overrides }, parameters, hidden).map((row) => row.message);
    };
    expect(unused(switchedRoot(false))).toEqual(['Override "Gone" names no parameter of the parent Material, so it is not used.']);
    expect(unused(switchedRoot(false), { Gloss: { kind: "staticSwitch", value: true } }))
      .toEqual(['Override "Gloss" is a Static Switch, but the parent Material\'s "Gloss" parameter is a Float, so it is not used.']);
    expect(unused(switchedRoot(false, false))).toHaveLength(3);
  });
});
