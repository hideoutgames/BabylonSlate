import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { afterEach, expect, it, vi } from "vitest";
import { compileMaterialPlan } from "./material-compiler";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

/** The calls that read a texture in each stage of a Material whose `to` is a texture node of `type`. */
async function reads(type: string, to = "emissive") {
  const engine = new NullEngine(), scene = new Scene(engine), image = new Texture(null, scene);
  engines.push(engine);
  vi.spyOn(image, "isReady").mockReturnValue(true);
  const doc = createDefaultMaterialDocument("Bricks"), position = { x: 0, y: 0 };
  doc.shadingModel = "unlit";
  doc.nodes.push(
    { id: "bricks", type, position, properties: { textureGuid: "bricks", "default:bias": [1.5], "default:ddx": [0.25, 0], "default:ddy": [0, 0.25] } },
    { id: "uv", type: "input.uv", position, properties: {} },
  );
  doc.edges.push({ id: "at", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "bricks", targetPinId: "uv" }, { id: "shown", sourceNodeId: "bricks", sourcePinId: "rgb", targetNodeId: "output", targetPinId: to });
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "bricks", resolveTexture: () => image });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  expect(await compiled.ready).toEqual([]);
  // Babylon's vertex stage has a helper for morph targets besides.
  const calls = (shader: string) => (shader.match(/\btexture(?:2D|Lod|Grad|2DLodEXT)\(.*\);/g) ?? []).filter((call) => !call.startsWith("texture2D(smp"));
  const [vertex, fragment] = compiled.material.compiledShaders.split("// Fragment shader");
  return { vertex: calls(vertex!), fragment: calls(fragment!) };
}

it("adds the bias of a Texture Sample Bias to the one the view's quality gives every sample", async () => {
  const { vertex, fragment } = await reads("texture.sampleBias");
  expect(vertex).toEqual([]);
  expect(fragment).toEqual([expect.stringMatching(/^texture2D\(\w+,\s*hapticTextureUv\w*\(\w+\), \S+ \+ hapticTextureLodBias\);$/)]);
});

it("hands a Texture Sample Derivatives its steps, as far apart as the view's quality samples, and turned as its UV is", async () => {
  const { fragment } = await reads("texture.sampleDerivatives");
  const step = String.raw`\(hapticTextureUv\w*\(\S+\) - hapticTextureUv\w*\(vec2\(0\.0\)\)\) \* exp2\(hapticTextureLodBias\)`;
  expect(fragment).toEqual([expect.stringMatching(new RegExp(String.raw`^textureGrad\(\w+,\s*hapticTextureUv\w*\(\w+\), ${step}, ${step}\);$`))]);
});

it("reads by its steps in the vertex stage too, where the view's quality has no say", async () => {
  const { vertex } = await reads("texture.sampleDerivatives", "worldPositionOffset");
  expect(vertex.length).toBeGreaterThan(0);
  for (const call of vertex) expect(call).toMatch(/^textureGrad\(\w+,\s*\w+, \S+, \S+\);$/);
});
