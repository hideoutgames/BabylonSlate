import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { createDefaultMaterialDocument, createDefaultMaterialFunctionDocument } from "@haptic/shader-graph";
import type { OpenDocument } from "./document-service";
import { createOpenGraphChecks, type GraphCheck } from "./open-graph-checks";
import type { ProjectService } from "./project-service";
// Loaded on demand by the first check; here, outside any test's time limit.
import "./open-graph-diagnostics";

type Asset = { path: string; header: { guid: string; name: string; type: string; payload?: unknown } };

const asset = (path: string, type: string, guid = path): Asset => ({ path, header: { guid, name: path.split("/").at(-1)!.split(".")[0]!, type } });
const open = (kind: string, path: string, content: unknown): OpenDocument =>
  ({ id: `${kind}:${path}`, ref: { kind, path, label: path }, content, layout: null, dirty: true }) as unknown as OpenDocument;

/** The service over `documents`, whose files `stored` holds by path. */
function setup(documents: OpenDocument[], assets: Asset[] = [], stored: Record<string, () => unknown> = {}) {
  const project = {
    registry: {
      generation: 1, list: () => assets, listRoots: () => [], folderTree: () => ({ path: "", children: [] }),
      getByPath: (path: string) => assets.find((entry) => entry.path === path),
      getByGuid: (guid: string) => assets.find((entry) => entry.header.guid === guid),
    },
    extensions: { getSnapshot: () => ({ assetTypes: [] }) },
    loadDocument: async (_kind: string, path: string) => {
      if (!stored[path]) throw new Error(`No file ${path}`);
      return stored[path]();
    },
  } as unknown as ProjectService;
  return createOpenGraphChecks({
    documents: { getOpenDocumentsOrdered: () => documents, getDocument: (id) => documents.find((doc) => doc.id === id) },
    project, projectDocument: () => null,
  });
}

const rowsOf = (checks: readonly GraphCheck[]) => checks.map((check) => [check.documentId, check.rows.filter((row) => row.severity === "error").map((row) => [row.code, row.graphId, row.nodeId])]);

/** A Branch whose Condition takes Event Tick's Delta Seconds: a type mismatch on `branch`. */
const MISMATCH = {
  nodes: [
    { id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} },
    { id: "branch", type: "flow.branch", position: { x: 300, y: 0 }, data: {} },
  ],
  edges: [
    { id: "e1", source: "tick", target: "branch", sourceHandle: "execOut", targetHandle: "execIn" },
    { id: "e2", source: "tick", target: "branch", sourceHandle: "deltaSeconds", targetHandle: "condition" },
  ],
};

afterEach(() => vi.restoreAllMocks());

describe("createOpenGraphChecks", () => {
  it("checks Classes and the scripts of Scenes and Scene Layers, whatever their tab shows, and only the documents named", async () => {
    const documents = [
      open("graph", "assets/Hero.class.hasset", MISMATCH),
      open("scene", "assets/Main.scene.hasset", { actors: [], script: MISMATCH }),
      open("scene-layer", "assets/Hud.layer.hasset", { actors: [], script: MISMATCH }),
      // Neither a restored tab that has not loaded nor a document without a graph is checked.
      open("graph", "assets/Unread.class.hasset", null),
      open("material-instance", "assets/Rock.matinst.hasset", {}),
      open("code", "assets/Tool.code.hasset", { source: "class {" }),
    ];
    const checks = setup(documents, [
      asset("assets/Hero.class.hasset", "Class"), asset("assets/Main.scene.hasset", "Scene"), asset("assets/Hud.layer.hasset", "SceneLayer"),
    ]);
    const mismatch = (id: string) => [id, [["type.mismatch", id, "branch"]]];
    const all = await checks.check();
    expect(rowsOf(all)).toEqual(documents.slice(0, 3).map((doc) => mismatch(doc.id)));
    expect(all[0]!.content).toBe(MISMATCH);
    expect(rowsOf(await checks.check([documents[1]!.id]))).toEqual([mismatch(documents[1]!.id)]);
  });

  it("checks an Animation Graph's State Machine, and rules and state graphs no tab shows, each under its own id", async () => {
    const doc = createDefaultAnimGraph();
    const [first, second] = [doc.stateMachine.states[0]!, { ...structuredClone(doc.stateMachine.states[0]!), id: "twin" }];
    const unknown = { id: "lost", type: "no.such.node", position: { x: 0, y: 0 }, data: {} };
    second.stateGraph.nodes.push(unknown);
    doc.stateMachine.states = [first, second];
    doc.stateMachine.transitions = [{
      id: "go", fromStateId: first.id, toStateId: second.id, blendSeconds: 0, priority: 0,
      ruleGraph: { nodes: [unknown], edges: [] },
    } as unknown as (typeof doc.stateMachine.transitions)[number]];
    const id = "anim-graph-3d:assets/Loco.anim3d.hasset";
    const [check] = await setup([open("anim-graph-3d", "assets/Loco.anim3d.hasset", doc)], [asset("assets/Loco.anim3d.hasset", "AnimationGraph3D")]).check();
    const errors = rowsOf([check!])[0]![1];
    expect(errors).toEqual(expect.arrayContaining([
      ["anim.duplicateStateName", `${id}:anim`, "twin"],
      ["node.unknown_type", `${id}:go`, "lost"],
      ["node.unknown_type", `${id}:pose-state:twin`, "lost"],
    ]));
  });

  it("reads the Material Functions a Material calls from their open tab, else their file", async () => {
    const material = createDefaultMaterialDocument("Rock");
    material.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "wave" } });
    const wave = asset("assets/Wave.matfunc.hasset", "MaterialFunction", "wave");
    const assets = [asset("assets/Rock.material.hasset", "Material"), wave];
    const document = open("material", "assets/Rock.material.hasset", material);
    const missing = async (documents: OpenDocument[], stored: Record<string, () => unknown>) =>
      (await setup(documents, assets, stored).check([document.id]))[0]!.rows.some((row) => row.code === "material.function.missing");
    const content = () => createDefaultMaterialFunctionDocument("Wave");
    expect(await missing([document], {})).toBe(true);
    expect(await missing([document], { [wave.path]: content })).toBe(false);
    expect(await missing([document, open("material-function", wave.path, content())], {})).toBe(false);
  });

  it("checks again when an edit lands while it reads files, and leaves out a document closed meanwhile", async () => {
    const material = createDefaultMaterialDocument("Rock");
    material.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "wave" } });
    const wave = asset("assets/Wave.matfunc.hasset", "MaterialFunction", "wave");
    const hero = open("graph", "assets/Hero.class.hasset", MISMATCH), rock = open("material", "assets/Rock.material.hasset", material);
    const documents = [hero, rock, open("graph", "assets/Gone.class.hasset", MISMATCH)];
    const fixed = { ...MISMATCH, edges: MISMATCH.edges.slice(0, 1) };
    const checks = setup(documents, [wave], { [wave.path]: () => {
      hero.content = fixed as never;
      if (documents.length === 3) documents.pop();
      return createDefaultMaterialFunctionDocument("Wave");
    } });
    const result = await checks.check();
    expect(result.map((check) => check.documentId)).toEqual([hero.id, rock.id]);
    expect(result[0]!.content).toBe(fixed);
    expect(result[0]!.rows.filter((row) => row.severity === "error")).toEqual([]);
  });

  it("hands what it finds to its subscribers for a save, which goes on when a check fails", async () => {
    const documents = [open("graph", "assets/Hero.class.hasset", MISMATCH)];
    const checks = setup(documents);
    const listener = vi.fn();
    const stop = checks.subscribe(listener);
    await checks.show();
    expect(rowsOf(listener.mock.calls[0]![0])).toEqual([["graph:assets/Hero.class.hasset", [["type.mismatch", "graph:assets/Hero.class.hasset", "branch"]]]]);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    documents[0]!.content = { get nodes(): never { throw new Error("unreadable"); }, edges: [] } as never;
    await expect(checks.show()).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalledOnce();
    stop();
    documents[0]!.content = MISMATCH as never;
    await checks.show();
    expect(listener).toHaveBeenCalledOnce();
  });
});
