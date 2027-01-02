import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { createDefaultMaterialDocument, lowerMaterialDocument, type MaterialBlendMode, type MaterialDocument, type MaterialDomain } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";
import { limitSceneColorGlsl } from "./scene-color-limit";
import { SKY_CAPTURE_SHADER, SKY_SHADER } from "./sky-shader";

let engine: NullEngine, scene: Scene;
beforeAll(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterAll(() => { scene.dispose(); engine.dispose(); });

/** The fragment code of a Material of its kind, as the compiler builds it. */
async function fragment(domain: MaterialDomain, shadingModel?: MaterialDocument["shadingModel"], blendMode?: MaterialBlendMode, overlay?: boolean): Promise<string> {
  const doc = createDefaultMaterialDocument("Color", domain);
  Object.assign(doc, shadingModel && { shadingModel }, blendMode && { blendMode });
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "color", overlay });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  await compiled.ready;
  const source = compiled.material.compiledShaders.split("// Fragment shader").slice(1).join("");
  compiled.dispose();
  return source;
}

describe("the limit of a scene color", () => {
  it.each([
    ...(["pbr", "unlit"] as const).flatMap((shading) => (["opaque", "masked", "translucent", "additive", "multiply"] as const).map((blend) => ["surface", shading, blend] as const)),
    ["landscape", "pbr", "opaque"],
    ...(["translucent", "additive", "multiply", "opaque"] as const).map((blend) => ["decal", "pbr", blend] as const),
    ["portal", undefined, undefined],
    ["particle", undefined, undefined],
    ["text", undefined, undefined],
    ["postProcess", undefined, undefined],
  ] as const)("is the last thing a %s Material's color passes (%s, %s)", async (domain, shading, blend) => {
    const source = await fragment(domain, shading, blend);
    const limited = source.lastIndexOf(`gl_FragColor.rgb = ${limitSceneColorGlsl("gl_FragColor.rgb")};`);
    expect(limited).toBeGreaterThan(0);
    // World Debug's flat grey and the geometry pass's outputs, which hold no color, come after it.
    const after = source.slice(limited).split("PREPASS")[0]!.split("\n").slice(1).filter((line) => /gl_FragColor(\.rgb)? = /.test(line));
    expect(after.filter((line) => !line.includes("vec4(0.5, 0.5, 0.5"))).toEqual([]);
  });

  // The power of a color below 0 is no number.
  it.each(["particle", "text"] as const)("comes after an encoding of no color below 0 in a %s Material", async (domain) => {
    const encoded = [...(await fragment(domain)).split("void main(void)")[1]!.matchAll(/to(?:Gamma|Linear)Space\((.*)\);/g)].map(([, color]) => color!);
    expect(encoded.length).toBeGreaterThan(0);
    for (const color of encoded.filter((value) => value !== "gl_FragColor")) expect(color).toMatch(/^vec4\(max\(.*\.rgb, vec3\(0\.0\)\), .*\.a\)$/);
  });

  it.each([
    ["a surface's", "surface", "pbr", "opaque", false],
    ["an unlit surface's", "surface", "unlit", "opaque", false],
    ["a User Interface Material's", "ui", undefined, undefined, false],
    ["a multiplying surface's", "surface", "unlit", "multiply", false],
    ["a multiplying Decal's", "decal", "pbr", "multiply", false],
    ...(["opaque", "translucent", "additive", "multiply"] as const).map((blend) => [`an unlit ${blend} surface's in a Scene Layer`, "surface", "unlit", blend, true] as const),
    ["a lit surface's in a Scene Layer", "surface", "pbr", "opaque", true],
  ] as const)("shows %s color below 0 as 0, whose power is no number", async (_whose, domain, shading, blend, overlay) => {
    const source = (await fragment(domain, shading, blend, overlay)).split("void main(void)")[1]!;
    const shown = [...source.matchAll(/(?:gl_FragColor\s+= toGammaSpace|= applyImageProcessing)\((.*)\);/g)].map(([, color]) => color!);
    expect(shown.length).toBeGreaterThan(0);
    for (const color of shown) expect(color).toMatch(/^vec4\(max\((\w+)\.rgb, vec3\(0\.0\)\), \1\.a\)$/);
  });

  it.each(["drawn", "captured for its light"])("holds the Atmosphere as it is %s, however bright its sun", (kind) => {
    const source = ShaderStore.ShadersStore[`${kind === "drawn" ? SKY_SHADER : SKY_CAPTURE_SHADER}FragmentShader`]!;
    expect(source.slice(source.lastIndexOf("gl_FragColor"))).toMatch(/^gl_FragColor = vec4\(clamp\(sky(Hazed|Radiance)\(.*\), -64000\.0, 64000\.0\), 1\.0\);/);
  });
});
