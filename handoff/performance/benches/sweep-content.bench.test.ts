import { appendFileSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, it } from "vitest";
import type { ProjectDocument } from "@haptic/core";
import { normalizeMaterialDocument, normalizeMaterialFunctionDocument } from "@haptic/shader-graph";
import { engineContentStorage } from "@haptic/assets/test-support/engine-content-node";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { DocumentService } from "./document-service";
import { createPlayContentService } from "./play-content-service";
import { ProjectService } from "./project-service";

const out = (name: string, value: number, unit = "ms") => appendFileSync(process.env.SWEEP_OUT!, JSON.stringify({ name, value, unit }) + "\n");
const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
let project: ProjectService, document: ProjectDocument;
beforeAll(async () => {
  const engine = await engineContentStorage();
  project = new ProjectService(new MemoryStorageAdapter("documents"), { encode: async () => ({ ktx2: new Uint8Array(), wallMs: 0 }) });
  project.setEnginePluginStorage(engine);
  const start = performance.now();
  await project.createEmptyProject("FeatureTest", { kind: "feature-test" });
  out("create the Feature Test in memory", performance.now() - start);
  document = (await project.loadCurrentProject()).document;
}, 600_000);
afterAll(() => project?.dispose());

it("script compile", async () => {
  const compile = async () => {
    const service = createPlayContentService({ documents: new DocumentService(), project, readAssetChunk: (path, chunk) => project.readAssetChunk(path, chunk), projectDocument: () => document, onPreviewScriptsCompiled: () => {} });
    const time = async () => { const start = performance.now(); const result = await service.collectPlayPreviewScripts(undefined, undefined, document, { traceExecution: true }); return [performance.now() - start, result] as const; };
    const [cold, result] = await time(), [again] = await time();
    return { cold, again, result };
  };
  const cold: number[] = [], again: number[] = [];
  let source = 0, bundles = 0;
  for (let round = 0; round < 7; round++) {
    const run = await compile();
    if (round === 0) out("compile scripts, first in the process", run.cold);
    else { cold.push(run.cold); again.push(run.again); }
    source = run.result.bundles.reduce((sum, bundle) => sum + bundle.source.length, 0); bundles = run.result.bundles.length;
  }
  out("compile scripts, a new service in a warm process", median(cold)); out("compile scripts, the same service again", median(again));
  out("script bundles", bundles, "count"); out("script source", source, "chars");
}, 600_000);

it("writes the project's Materials for the render benchmark", async () => {
  const assets = project.registry!.list();
  const functions: Array<[string, unknown]> = [], materials: Array<[string, unknown]> = [];
  for (const asset of assets.filter((entry) => entry.header.type === "MaterialFunction")) functions.push([asset.header.guid, normalizeMaterialFunctionDocument(await project.loadDocument("material-function", asset.path))]);
  for (const asset of assets.filter((entry) => entry.header.type === "Material")) materials.push([asset.path, normalizeMaterialDocument(await project.loadDocument("material", asset.path))]);
  writeFileSync(process.env.SWEEP_OUT! + ".materials.json", JSON.stringify({ functions, materials }));
}, 600_000);
