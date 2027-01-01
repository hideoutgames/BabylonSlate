import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, type MaterialBlendMode, type MaterialDocument, type MaterialDomain } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";
import { limitSceneColorGlsl, SCENE_COLOR_LIMIT } from "./scene-color-limit";

let engine: NullEngine, scene: Scene;
beforeAll(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterAll(() => { scene.dispose(); engine.dispose(); });

/** The fragment code of a Material of its kind, as the compiler builds it. */
async function fragment(domain: MaterialDomain, shadingModel?: MaterialDocument["shadingModel"], blendMode?: MaterialBlendMode): Promise<string> {
  const doc = createDefaultMaterialDocument("Color", domain);
  Object.assign(doc, shadingModel && { shadingModel }, blendMode && { blendMode });
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "color" });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  await compiled.ready;
  const source = compiled.material.compiledShaders.split("// Fragment shader").slice(1).join("");
  compiled.dispose();
  return source;
}

describe("the limit of a scene color", () => {
  // A half float ends at 65,504, and Bloom's packed targets at 64,512 in blue.
  it("holds in every target a scene color is stored in", () => {
    expect(SCENE_COLOR_LIMIT).toBeLessThan(64_512);
    expect(limitSceneColorGlsl("color")).toBe("clamp(color, -64000.0, 64000.0)");
  });

  it.each([
    ...(["pbr", "unlit"] as const).flatMap((shading) => (["opaque", "masked", "translucent", "additive", "multiply"] as const).map((blend) => ["surface", shading, blend] as const)),
    ["landscape", "pbr", "opaque"],
    ...(["translucent", "additive", "multiply", "opaque"] as const).map((blend) => ["decal", "pbr", blend] as const),
    ["portal", undefined, undefined],
    ["particle", undefined, undefined],
    ["postProcess", undefined, undefined],
  ] as const)("is the last thing a %s Material's color passes (%s, %s)", async (domain, shading, blend) => {
    const source = await fragment(domain, shading, blend);
    const limited = source.lastIndexOf(`gl_FragColor.rgb = ${limitSceneColorGlsl("gl_FragColor.rgb")};`);
    expect(limited).toBeGreaterThan(0);
    // World Debug's flat grey and the geometry pass's outputs, which hold no color, come after it.
    const after = source.slice(limited).split("PREPASS")[0]!.split("\n").slice(1).filter((line) => /gl_FragColor(\.rgb)? = /.test(line));
    expect(after.filter((line) => !line.includes("vec4(0.5, 0.5, 0.5"))).toEqual([]);
  });
});
