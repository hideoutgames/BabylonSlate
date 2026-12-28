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
});
