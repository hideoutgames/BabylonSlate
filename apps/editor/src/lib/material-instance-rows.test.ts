import { describe, expect, it } from "vitest";
import type { MaterialParameterValue } from "@haptic/core";
import { createDefaultMaterialInstanceDocument } from "@haptic/shader-graph";
import { materialInstanceOverrideDiagnostics, materialInstanceParameterRows, setMaterialInstanceOverride, unusedMaterialInstanceOverrides } from "./material-instance-rows";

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
    ])).toEqual(["Gone", "Tint"]);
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
    const rows = materialInstanceOverrideDiagnostics(document, parameters);
    expect(rows.map((row) => [row.severity, row.message])).toEqual([
      ["warning", "Override \"Albedo\" is a Vector3, but the parent Material's \"Albedo\" parameter is a Texture, so it is not used."],
      ["warning", "Override \"Gone\" names no parameter of the parent Material, so it is not used."],
      ["warning", "Override \"Tint\" is a Float, but the parent Material's \"Tint\" parameter is a Color, so it is not used."],
    ]);
    expect(rows.map((row) => row.message.match(/"([^"]+)"/)![1])).toEqual(unusedMaterialInstanceOverrides(document, parameters));
  });

  it("edits Vector2 and Vector3 parameters as vector rows of their width", () => {
    const document = { ...createDefaultMaterialInstanceDocument("Rock", "root"), overrides: { Tiling: { kind: "vec2", value: [3, 3] } } } as
      ReturnType<typeof createDefaultMaterialInstanceDocument>;
    const commits: ReturnType<typeof createDefaultMaterialInstanceDocument>[] = [];
    const rows = materialInstanceParameterRows(document, [
      { name: "Tiling", inherited: { kind: "vec2", value: [1, 1] } },
      { name: "Glow", inherited: { kind: "vec3", value: [0, 0.5, 1] } },
    ], { commit: (next) => commits.push(next), textureIdentity: () => ({}) as never, onPickTexture: () => undefined });
    const [tiling, glow] = rows as Array<Extract<(typeof rows)[number], { kind: "vector3" }>>;
    // The override shows by its Reset, from the inherited value; a status line would move the rows below.
    expect([tiling!.kind, tiling!.axes, tiling!.value, tiling!.defaultValue, tiling!.status]).toEqual(["vector3", ["X", "Y"], [3, 3, 0], [1, 1, 0], undefined]);
    expect([glow!.axes, glow!.value]).toEqual([undefined, [0, 0.5, 1]]);
    // The parent took the override's value since: the row has no Reset, so it says the value is still its own.
    const [equal] = materialInstanceParameterRows(document, [{ name: "Tiling", inherited: { kind: "vec2", value: [3, 3] } }],
      { commit: () => undefined, textureIdentity: () => ({}) as never, onPickTexture: () => undefined });
    expect(equal!.status).toBe("Overridden");
    glow!.onChange([1, 2, 3]);
    tiling!.onChange([1, 1, 0]);
    expect(commits[0]!.overrides.Glow).toEqual({ kind: "vec3", value: [1, 2, 3] });
    // Back to the inherited value clears the override.
    expect(commits[1]!.overrides).toEqual({});
  });
});
