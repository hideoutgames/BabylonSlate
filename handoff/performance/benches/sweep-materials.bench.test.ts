import { appendFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { lowerMaterialDocument, normalizeMaterialDocument, normalizeMaterialFunctionDocument } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";

const out = (name: string, value: number, unit = "ms") => appendFileSync(process.env.SWEEP_OUT!, JSON.stringify({ name, value, unit }) + "\n");
const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
it("Material compile", async () => {
  const source = JSON.parse(readFileSync(process.env.SWEEP_MATERIALS!, "utf8")) as { functions: Array<[string, unknown]>; materials: Array<[string, unknown]> };
  const functions = new Map(source.functions.map(([guid, doc]) => [guid, normalizeMaterialFunctionDocument(doc as never)]));
  const materials = source.materials.map(([path, doc]) => ({ path, doc: normalizeMaterialDocument(doc as never) }));
  const engine = new NullEngine(), scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("camera", Vector3.Zero(), scene);
  MeshBuilder.CreateBox("box", {}, scene);
  const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene);
  const lower: number[] = [], build: number[] = [];
  const shaders: Record<string, [number, number, string]> = {}, failed: string[] = [];
  for (let round = 0; round < 7; round++) {
    let start = performance.now();
    const plans = materials.map(({ path, doc }) => ({ path, lowered: lowerMaterialDocument(doc, { functions, textureExists: () => true } as never) }));
    const lowered = performance.now() - start;
    start = performance.now();
    const built = plans.map(({ path, lowered: plan }) => {
      try { return { path, result: plan.ok ? compileMaterialPlan(plan.plan, { scene, name: path, resolveTexture: () => texture }) : null }; } catch (error) { if (!round) failed.push(`${path}: ${String((error as Error).stack).slice(0, 600)}`); return { path, result: null }; }
    });
    const problems = await Promise.all(built.map(({ result }) => result?.ok ? result.ready : Promise.resolve([])));
    const compiled = performance.now() - start;
    if (!round) problems.forEach((list, at) => { if (list.length) failed.push(`${built[at]!.path}: ${JSON.stringify(list).slice(0, 300)}`); });
    if (round === 0) for (const { path, result } of built) {
      if (!result?.ok) { failed.push(`${path}: ${JSON.stringify((result as { diagnostics?: unknown } | null)?.diagnostics ?? null).slice(0, 300)}`); continue; }
      const [v = "", f = ""] = (result.material.compiledShaders ?? "").split("// Fragment shader");
      shaders[path] = [v.length, f.length, createHash("sha1").update(v + f).digest("hex").slice(0, 8)];
    }
    for (const { result } of built) if (result?.ok) (result as { dispose?: () => void }).dispose?.();
    if (round > 0) { lower.push(lowered); build.push(compiled); } else { out("lower Materials, first", lowered); out("build Materials, first", compiled); }
  }
  const lengths = Object.values(shaders);
  out("lower Materials", median(lower)); out("build Materials", median(build));
  out("Materials", materials.length, "count"); out("Materials built", lengths.length, "count");
  out("vertex shader length", lengths.reduce((sum, [v]) => sum + v, 0), "chars"); out("fragment shader length", lengths.reduce((sum, [, f]) => sum + f, 0), "chars");
  appendFileSync(process.env.SWEEP_OUT! + ".shaders", JSON.stringify({ shaders, failed }) + "\n");
  engine.dispose();
}, 600_000);
