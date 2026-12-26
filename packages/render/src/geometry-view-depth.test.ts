import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";
import { unlitMaterial } from "./unlit-material";

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()!(); });

function host(blendFloat: boolean): Scene {
  const engine = new NullEngine();
  Object.assign(engine.getCaps(), { textureFloatRender: true, textureHalfFloatRender: true, blendFloat });
  const scene = new Scene(engine);
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  return scene;
}

function graphMaterial(scene: Scene): NodeMaterial {
  const plan = lowerMaterialDocument(createDefaultMaterialDocument("Surface"));
  if (!plan.ok) throw new Error(JSON.stringify(plan.diagnostics));
  const result = compileMaterialPlan(plan.plan, { scene, name: "surface" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  disposers.push(result.dispose);
  return result.material as NodeMaterial;
}

const materials: ReadonlyArray<readonly [string, (scene: Scene) => NodeMaterial]> = [
  ["a graph Material", graphMaterial],
  ["the unlit Material", (scene) => unlitMaterial(scene, { textured: false, backFaceCulling: true, fog: true, role: "world" })],
];

/** What the Material's fragment writes to the geometry pass's view depth: shader text, as no unit test draws. */
async function viewDepthWrite(material: NodeMaterial): Promise<string> {
  await vi.waitFor(() => expect((material as unknown as { _buildWasSuccessful: boolean })._buildWasSuccessful).toBe(true));
  const write = /defined\(PREPASS_DEPTH\) && PREPASS_DEPTH_INDEX == 0\n(.*)\n/.exec(material.compiledShaders);
  if (!write) throw new Error("The Material writes no view depth.");
  return write[1]!;
}

describe("the view depth a surface writes to a geometry pass", () => {
  it.each(materials)("%s ends it where a half-float target, a device's without float blending, still holds it", async (_name, create) => {
    expect(await viewDepthWrite(create(host(false)))).toMatch(/= vec4\(clamp\(.*z, -65000\.0, 65000\.0\), /);
  });
  it.each(materials)("%s keeps it whole for a 32-bit target", async (_name, create) => {
    expect(await viewDepthWrite(create(host(true)))).not.toContain("clamp(");
  });
});
