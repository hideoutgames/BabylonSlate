import { describe, expect, it } from "vitest";
import { assetReferenceLabel, formatAssetReference, parseAssetReference } from "./asset-reference";
import { findCodeCalls } from "./code-calls";

describe("Asset References", () => {
  it("round-trip path and guid, and read a bare guid", () => {
    const text = formatAssetReference({ path: "assets/Textures/Rock.texture.hasset", guid: "3f2a-91" });
    expect(text).toBe("assets/Textures/Rock.texture.hasset#3f2a-91");
    expect(parseAssetReference(text)).toEqual({ path: "assets/Textures/Rock.texture.hasset", guid: "3f2a-91" });
    expect(parseAssetReference("  3f2a-91 ")).toEqual({ path: "", guid: "3f2a-91" });
    expect(formatAssetReference({ path: "", guid: "3f2a-91" })).toBe("3f2a-91");
  });

  it("take the guid after the last #, whatever the path says, and refuse text with no guid", () => {
    // A stale path is only a hint: the guid still names the asset.
    expect(parseAssetReference("assets/Old #name.hasset#g-1")).toEqual({ path: "assets/Old #name.hasset", guid: "g-1" });
    expect(assetReferenceLabel({ path: "", guid: "g-1" })).toBe("g-1");
    for (const bad of ["", "   ", "assets/Rock#", "two words", 42, null]) expect(parseAssetReference(bad)).toBeNull();
  });
});

describe("findCodeCalls", () => {
  it("finds calls with their type argument and literal arguments, never inside strings, comments or templates", () => {
    const source = [
      "// Engine.Assets.loadAsset('in a comment')",
      "const a = Engine.Assets.loadAsset<Texture>(\"assets/Rock#g-1\");",
      "const b = \"Engine.Assets.loadAsset('in a string')\"; /* Engine.Assets.loadAsset('x') */",
      "const c = `${Engine.Assets.loadAsset(ref)} Engine.Assets.loadAsset('text')`;",
      "const d = x.Engine.Assets.loadAsset('member'); const r = /Engine.Assets.loadAsset('re')/;",
      "const e = Engine.Assets.loadAsset(`g-2`, \"Sound\");",
    ].join("\n");
    const calls = findCodeCalls(source, "Engine.Assets.loadAsset");
    expect(calls.map((call) => [call.line, call.column, call.typeArgument, call.arguments.map((arg) => arg.literal ?? null)])).toEqual([
      [2, 11, "Texture", ["assets/Rock#g-1"]],
      [4, 14, undefined, [null]],
      [6, 11, undefined, ["g-2", "Sound"]],
    ]);
    expect(source.slice(calls[0]!.open, calls[0]!.close + 1)).toBe("(\"assets/Rock#g-1\")");
  });
});
