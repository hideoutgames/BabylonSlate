import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MaterialHelperGeometryRendering } from "@babylonjs/core/Materials/materialHelper.geometryrendering";
import type { Material } from "@babylonjs/core/Materials/material";
import { NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { declareNormalizedViewDepth } from "./geometry-surface-output-block";
import { compileMaterialPlan } from "./material-compiler";
import { setUnlitMaterial } from "./unlit-material";

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()!(); });

/** The defines `mesh` draws with in a geometry pass whose one texture is `output`. */
async function geometryPassDefines(scene: Scene, material: Material | null, output: string): Promise<string> {
  const mesh = MeshBuilder.CreateBox("mesh", {}, scene);
  if (material) mesh.material = material; else setUnlitMaterial(mesh, { textured: false, backFaceCulling: true, fog: false, role: "world" }, { texture: null, color: [1, 1, 1], alpha: 1, blend: false, cutoff: 0, textureAlpha: false, twoSided: false });
  const engine = scene.getEngine(), previous = engine.currentRenderPassId, pass = engine.createRenderPassId("geometry");
  MaterialHelperGeometryRendering.CreateConfiguration(pass).defines[`${output}_INDEX`] = 0;
  disposers.push(() => { MaterialHelperGeometryRendering.DeleteConfiguration(pass); });
  engine.currentRenderPassId = pass;
  try {
    await vi.waitFor(() => { mesh.material!.unfreeze(); expect(mesh.material!.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true); });
    return String(mesh.subMeshes[0]!._getDrawWrapper(pass)?.effect?.defines);
  } finally {
    engine.currentRenderPassId = previous;
  }
}

describe("geometry pass outputs", () => {
  // Babylon's NodeMaterial lists the defines of every geometry output but the normalized view depth, so its program
  // wrote none and Scene Depth in a Post-Process Material read the far plane at every pixel.
  it.each(["PREPASS_NORMALIZED_VIEW_DEPTH", "PREPASS_DEPTH", "PREPASS_WORLD_NORMAL", "PREPASS_REFLECTIVITY"])("compiles an authored and an unlit Material that write %s", async (output) => {
    const engine = new NullEngine(), scene = new Scene(engine);
    disposers.push(() => { scene.dispose(); engine.dispose(); });
    const lowered = lowerMaterialDocument(createDefaultMaterialDocument());
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "authored" });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    expect(await compiled.ready).toEqual([]);
    for (const material of [compiled.material, null]) {
      const defines = await geometryPassDefines(scene, material, output);
      expect(defines).toMatch(new RegExp(`^#define ${output}$`, "m"));
      expect(defines).toMatch(new RegExp(`^#define ${output}_INDEX 0$`, "m"));
    }
  });

  it("lists the normalized view depth once for each defines object, however often a frame prepares it", () => {
    const [first, second] = [new NodeMaterialDefines(), new NodeMaterialDefines()];
    const rebuilds = [first, second].map((defines) => vi.spyOn(defines, "rebuild"));
    declareNormalizedViewDepth(first);
    expect(rebuilds[0]).not.toHaveBeenCalled();
    for (const defines of [first, second]) {
      Object.assign(defines, { PREPASS_NORMALIZED_VIEW_DEPTH: true, PREPASS_NORMALIZED_VIEW_DEPTH_INDEX: 0 });
      declareNormalizedViewDepth(defines);
      declareNormalizedViewDepth(defines);
      expect(defines.toString()).toContain("#define PREPASS_NORMALIZED_VIEW_DEPTH\n");
    }
    expect(rebuilds.map((rebuild) => rebuild.mock.calls.length)).toEqual([1, 1]);
    // Babylon's own rebuild keeps it.
    first.rebuild();
    expect(first.toString()).toContain("#define PREPASS_NORMALIZED_VIEW_DEPTH_INDEX 0");
  });
});
