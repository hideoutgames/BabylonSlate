import { expect, it, vi } from "vitest";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { classGraphFromHeaderPayload } from "../lib/logic-graph-document";
import { runtimeValueContextFromAssets } from "../lib/runtime-document-values";
import type { DocumentService, OpenDocument } from "./document-service";
import { createOpenGraphChecks } from "./open-graph-checks";
import { createPlayContentService } from "./play-content-service";
import type { ProjectService } from "./project-service";

/** The exports of each module the services loaded on demand, one entry for each call of a loader. */
const loads = vi.hoisted((): string[][] => []);
vi.mock("../lib/loaded-module", async (importOriginal) => {
  const { loadedModule } = await importOriginal<typeof import("../lib/loaded-module")>();
  return {
    loadedModule: <T extends object>(load: () => Promise<T>) => loadedModule(async () => {
      const module = await load();
      loads.push(Object.keys(module));
      return module;
    }),
  };
});

const LOCO = { path: "Loco.hasset", rootId: "project", header: { guid: "loco", type: "AnimationGraph3D", name: "Loco", payload: {} } };

/** Both services over a project with one closed Animation Graph and `open` in tabs. */
function setup(open: OpenDocument[] = []) {
  const project = {
    plugins: [],
    registry: {
      generation: 0, list: () => [LOCO], getRoot: () => undefined, getByGuid: () => undefined,
      getByPath: (path: string) => path === LOCO.path ? LOCO : undefined,
      listRoots: () => [{ id: "project" }], folderTree: () => ({ name: "assets", path: "assets", children: [], assets: [] }),
    },
    loadDocument: async () => createDefaultAnimGraph("Loco", { dimension: "3d" }),
  } as unknown as ProjectService;
  const documents = {
    getState: () => ({ openDocuments: new Map(open.map((doc) => [doc.id, doc])) }),
    getOpenDocumentsOrdered: () => open, getDocument: (id: string) => open.find((doc) => doc.id === id),
  } as unknown as DocumentService;
  return {
    graphChecks: createOpenGraphChecks({ documents, project, projectDocument: () => null }),
    playContent: createPlayContentService({ documents, project, readAssetChunk: async () => null, projectDocument: () => null, onPreviewScriptsCompiled: () => {} }),
  };
}

/** How often the module with each export was loaded while `run` ran. */
async function loadsOf(names: readonly string[], run: () => Promise<unknown>): Promise<number[]> {
  loads.length = 0;
  await run();
  return names.map((name) => loads.filter((exported) => exported.includes(name)).length);
}

it("loads the content checks once for two checks", async () => {
  const { playContent } = setup();
  const documents = [{ guid: "arena", type: "Scene", name: "Arena", path: "Arena.hasset", payload: { actors: [] } }];
  const check = () => playContent.checkPlayContent(documents, runtimeValueContextFromAssets([], classGraphFromHeaderPayload));
  expect(await loadsOf(["contentDiagnostics"], async () => { await check(); await check(); })).toEqual([1]);
});

it("loads the graph checks once for two open-graph checks", async () => {
  const graph = { id: "graph:Hero.hasset", ref: { kind: "graph", path: "Hero.hasset", label: "Hero" }, content: { nodes: [], edges: [] }, layout: null, dirty: false } as OpenDocument;
  const { graphChecks } = setup([graph]);
  expect(await loadsOf(["openGraphDiagnostics"], async () => {
    await graphChecks.check();
    graph.content = { nodes: [], edges: [] };
    expect(await graphChecks.check()).toHaveLength(1);
  })).toEqual([1]);
});

it("loads the script and graph checks once for two Animation Graph checks", async () => {
  // Two services, so the second one's graph has no rows of an earlier check.
  const check = () => setup().playContent.collectPlayPreviewScripts(new Set(["loco"]), undefined, undefined, { checkAnimGraphs: true });
  const run = async () => { await check(); await check(); };
  expect(await loadsOf(["openGraphDiagnostics", "scriptGraphRows"], run)).toEqual([1, 1]);
});
