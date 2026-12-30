import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { createDefaultMaterialDocument, createDefaultMaterialFunctionDocument } from "@haptic/shader-graph";
import type { ProjectDocument } from "@haptic/core";
import type { OpenDocument } from "./document-service";
import { createOpenGraphChecks, type GraphCheck } from "./open-graph-checks";
import type { ProjectService } from "./project-service";
// Loaded on demand by the first check; here, outside any test's time limit.
import { openGraphDiagnostics } from "./open-graph-diagnostics";

vi.mock("./open-graph-diagnostics", async (importOriginal) => {
  const original = await importOriginal<typeof import("./open-graph-diagnostics")>();
  return { ...original, openGraphDiagnostics: vi.fn(original.openGraphDiagnostics) };
});

type Asset = { path: string; rootId: string; header: { guid: string; name: string; type: string; parentClass?: string; payload?: unknown } };

const asset = (path: string, type: string, guid = path, rootId = "project"): Asset => ({ path, rootId, header: { guid, name: path.split("/").at(-1)!.split(".")[0]!, type } });
const open = (kind: string, path: string, content: unknown): OpenDocument =>
  ({ id: `${kind}:${path}`, ref: { kind, path, label: path }, content, layout: null, dirty: true }) as unknown as OpenDocument;

/** What a check reads besides documents and files, as a test changes it. */
interface Host {
  registry: { generation: number }; settings: Record<string, unknown>; assetTypes: unknown[];
  /** The content roots on storage whose revisions tell every write apart. */ strongRoots: string[];
  /** How often each stored file was rewritten, by path. */ writes: Record<string, number>;
  /** The files whose revision storage was asked for, and the documents loaded, in order. */ asked: string[]; loaded: string[];
  /** Runs before storage answers with a revision. */ onAsk: () => unknown;
}
const createHost = (): Host => ({
  registry: { generation: 1 }, settings: {}, assetTypes: [], strongRoots: ["project"], writes: {}, asked: [], loaded: [], onAsk: () => {},
});

/** The service over `documents`, whose files `stored` holds by path. */
function setup(documents: OpenDocument[], assets: Asset[] = [], stored: Record<string, () => unknown> = {}, host = createHost()) {
  const registry = () => Object.assign(host.registry, {
    list: () => assets, listRoots: () => [], folderTree: () => ({ path: "", children: [] }),
    getByPath: (path: string) => assets.find((entry) => entry.path === path),
    getByGuid: (guid: string) => assets.find((entry) => entry.header.guid === guid),
    storageFor: (rootId: string) => ({
      hasStrongSourceRevisions: host.strongRoots.includes(rootId),
      readBinaryRange: async (path: string, _offset: number, length: number) => {
        host.asked.push(path);
        await host.onAsk();
        if (!stored[path] || length > 0) throw new Error(`Cannot read ${length} bytes of ${path}`);
        return { bytes: new Uint8Array(), totalSize: 1, actualBytesRead: 0, revision: String(host.writes[path] ?? 0) };
      },
    }),
  });
  const project = {
    get registry() { return registry(); },
    extensions: { getSnapshot: () => ({ assetTypes: host.assetTypes }) },
    loadDocument: async (_kind: string, path: string) => {
      host.loaded.push(path);
      if (!stored[path]) throw new Error(`No file ${path}`);
      return stored[path]();
    },
  } as unknown as ProjectService;
  return createOpenGraphChecks({
    documents: { getOpenDocumentsOrdered: () => documents, getDocument: (id) => documents.find((doc) => doc.id === id) },
    project, projectDocument: () => ({ settings: host.settings }) as unknown as ProjectDocument,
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

describe("a check with nothing changed since the last one", () => {
  const checked = vi.mocked(openGraphDiagnostics);
  beforeEach(() => { checked.mockClear(); });

  const hero = () => open("graph", "assets/Hero.class.hasset", MISMATCH);
  /** A Material that calls the Material Function `wave`, whose tab is closed. */
  const rock = () => {
    const material = createDefaultMaterialDocument("Rock");
    material.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "wave" } });
    return open("material", "assets/Rock.material.hasset", material);
  };
  const WAVE = asset("assets/Wave.matfunc.hasset", "MaterialFunction", "wave");

  it("gives the last result without checking the graphs again, for the documents it was asked for", async () => {
    const documents = [hero(), open("scene", "assets/Main.scene.hasset", { actors: [], script: MISMATCH })];
    const checks = setup(documents);
    const first = await checks.check();
    expect(rowsOf(first)).toHaveLength(2);
    expect(await checks.check()).toEqual(first);
    expect(checked).toHaveBeenCalledTimes(1);
    expect((await checks.check([documents[1]!.id])).map((check) => check.documentId)).toEqual([documents[1]!.id]);
    expect(checked).toHaveBeenCalledTimes(2);
  });

  it.each<[string, (documents: OpenDocument[], host: Host) => void]>([
    ["an edit of an open document", ([doc]) => { doc!.content = { ...MISMATCH } as never; }],
    ["a registry change", (_documents, host) => { host.registry.generation += 1; }],
    ["another project's registry", (_documents, host) => { host.registry = { generation: host.registry.generation }; }],
    ["another default Save Game", (_documents, host) => { host.settings = { saveGame: { definitionGuid: "save" } }; }],
    ["another Color Palette", (_documents, host) => { host.settings = { colorPalettes: [{ id: "warm", name: "Warm", colors: [] }] }; }],
    ["an opened tab", (documents) => { documents.push(open("enum", "assets/Team.enum.hasset", {})); }],
    ["a closed tab", (documents) => { documents.pop(); }],
    ["tabs in another order", (documents) => { documents.reverse(); }],
    ["a changed Extension graph type", (_documents, host) => { host.assetTypes = []; }],
  ])("checks again after %s, and then not until the next change", async (_change, change) => {
    const documents = [hero(), open("extension-graph", "assets/Quest.quest.hasset", {}), open("structure", "assets/Item.struct.hasset", {})];
    const host = createHost();
    const checks = setup(documents, [], {}, host);
    await checks.check();
    change(documents, host);
    await checks.check();
    expect(checked).toHaveBeenCalledTimes(2);
    await checks.check();
    expect(checked).toHaveBeenCalledTimes(2);
  });

  const variable = (typeId: string, typeClassId: string, defaultValue: unknown) =>
    ({ nodes: [], edges: [], members: [{ id: "held", kind: "variable", name: "Held", typeId, typeClassId, defaultValue }] });
  const item = (...fields: string[]) => ({ guid: "item", name: "Item", fields: fields.map((id) => ({ id, name: id, typeId: "float" })) });
  const team = (...members: string[]) => ({ guid: "team", name: "Team", members: members.map((id, value) => ({ id, name: id, value })) });
  const base = (...variables: string[]) =>
    ({ nodes: [], edges: [], members: variables.map((id) => ({ id, kind: "variable", name: id, typeId: "bool", defaultValue: false })) });
  /** A Class whose Branch takes `armed`, a variable of its parent. */
  const readsArmed = {
    nodes: [...MISMATCH.nodes, { id: "get", type: "variables.get", position: { x: 0, y: 0 }, data: { variableId: "armed", variableName: "armed", implicitSelf: true, typeId: "bool" } }],
    edges: [MISMATCH.edges[0], { id: "e2", source: "get", target: "branch", sourceHandle: "value", targetHandle: "condition" }],
  };

  it.each<[string, OpenDocument, unknown, unknown, string]>([
    ["Structure loses the field a variable's default sets", open("structure", "assets/Item.struct.hasset", item("price", "weight")),
      item("price"), variable("struct", "item", { price: 1, weight: 2 }), "struct.missing_field"],
    ["Enum loses the member a variable's default names", open("enum", "assets/Team.enum.hasset", team("red", "blue")),
      team("red"), variable("enum", "team", "blue"), "enum.missing_member"],
    ["parent Class loses the variable a child reads", open("graph", "assets/Base.class.hasset", base("armed")),
      base(), readsArmed, "member.missing_variable"],
  ])("shows a problem of an unchanged graph when an open %s, and clears it when it is back", async (_change, dependency, broken, graph, code) => {
    const child = open("graph", "assets/Child.class.hasset", graph);
    const childAsset = asset(child.ref.path, "Class");
    childAsset.header.parentClass = "Base";
    const checks = setup([child, dependency], [asset("assets/Base.class.hasset", "Class"), childAsset]);
    const codes = async () => (await checks.check([child.id])).map((check) => [check.documentId, check.rows.map((row) => row.code)]);
    const intact = dependency.content;
    expect(await codes()).toEqual([[child.id, []]]);
    dependency.content = broken as never;
    expect(await codes()).toEqual([[child.id, [code]]]);
    dependency.content = intact;
    expect(await codes()).toEqual([[child.id, []]]);
  });

  it("checks again once its result was dropped, as a closed project drops it", async () => {
    const checks = setup([hero()]);
    await checks.check();
    checks.forget();
    await checks.check();
    expect(checked).toHaveBeenCalledTimes(2);
  });

  it("drops its result once no graph is open", async () => {
    const documents = [hero()], tabs = [...documents];
    const checks = setup(documents);
    await checks.check();
    documents.length = 0;
    expect(await checks.check()).toEqual([]);
    documents.push(...tabs);
    await checks.check();
    expect(checked).toHaveBeenCalledTimes(2);
  });

  it("keeps nothing of a check that was under way when its result was dropped", async () => {
    const wave = createDefaultMaterialFunctionDocument("Wave");
    let answer: ((content: unknown) => void) | undefined;
    // Only the first read is held.
    const checks = setup([rock()], [WAVE], { [WAVE.path]: () => answer ? wave : new Promise((resolve) => { answer = resolve; }) });
    const underWay = checks.check();
    await vi.waitFor(() => expect(answer).toBeDefined());
    checks.forget();
    answer!(wave);
    expect(await underWay).toHaveLength(1);
    await checks.check();
    expect(checked).toHaveBeenCalledTimes(2);
  });

  it("checks again after a closed document it reads failed to load", async () => {
    const stored: Record<string, () => unknown> = {};
    const checks = setup([rock()], [WAVE], stored);
    const missing = async () => (await checks.check())[0]!.rows.some((row) => row.code === "material.function.missing");
    expect(await missing()).toBe(true);
    stored[WAVE.path] = () => createDefaultMaterialFunctionDocument("Wave");
    expect(await missing()).toBe(false);
    expect(checked).toHaveBeenCalledTimes(2);
    expect(await missing()).toBe(false);
    expect(checked).toHaveBeenCalledTimes(2);
  });

  const functionCodes = async (checks: ReturnType<typeof setup>) =>
    (await checks.check())[0]!.rows.map((row) => row.code).filter((code) => code.startsWith("material.function."));
  const callOf = (functionGuid: string) => ({ id: `call-${functionGuid}`, type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid } });

  it.each<[string, string[], string]>([
    ["the project's storage with weak revisions", [], "project"],
    ["another content root's storage with weak revisions", ["project"], "plugin:waves"],
    ["the project's storage with strong revisions", ["project"], "project"],
    ["another content root's storage with strong revisions", ["plugin:waves"], "plugin:waves"],
  ])("reads a closed document again, whose file was rewritten unnoticed on %s", async (_storage, strongRoots, rootId) => {
    const host = { ...createHost(), strongRoots }, content = createDefaultMaterialFunctionDocument("Wave");
    const checks = setup([rock()], [asset(WAVE.path, "MaterialFunction", "wave", rootId)], { [WAVE.path]: () => content }, host);
    expect(await functionCodes(checks)).toEqual([]);
    content.nodes.push(callOf("wave"));
    host.writes[WAVE.path] = 1;
    expect(await functionCodes(checks)).toEqual(["material.function.recursive"]);
    expect(checked).toHaveBeenCalledTimes(2);
  });

  it("checks again when a file it read is gone, or was rewritten while it was read", async () => {
    const host = createHost();
    const stored: Record<string, () => unknown> = { [WAVE.path]: () => {
      host.writes[WAVE.path] ??= 1;
      return createDefaultMaterialFunctionDocument("Wave");
    } };
    const checks = setup([rock()], [WAVE], stored, host);
    await checks.check();
    expect(await functionCodes(checks)).toEqual([]);
    expect(checked).toHaveBeenCalledTimes(2);
    delete stored[WAVE.path];
    expect(await functionCodes(checks)).toEqual(["material.function.missing"]);
  });

  it("asks storage for the revisions of all the files it read at once, and loads none of them while they are unchanged", async () => {
    const material = rock();
    (material.content as unknown as { nodes: unknown[] }).nodes.push(callOf("ripple"));
    const ripple = asset("assets/Ripple.matfunc.hasset", "MaterialFunction", "ripple"), host = createHost();
    const content = () => createDefaultMaterialFunctionDocument("Wave");
    const checks = setup([material], [WAVE, ripple, asset("assets/Other.matfunc.hasset", "MaterialFunction")], { [WAVE.path]: content, [ripple.path]: content }, host);
    const first = await checks.check();
    host.asked = [];
    host.loaded = [];
    // No answer before both were asked for.
    let answer = () => {};
    const both = new Promise<void>((resolve) => { answer = resolve; });
    host.onAsk = () => { if (host.asked.length === 2) answer(); return both; };
    expect(await checks.check()).toEqual(first);
    expect(host.asked.sort()).toEqual([ripple.path, WAVE.path]);
    expect(host.loaded).toEqual([]);
    expect(checked).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (checks: ReturnType<typeof setup>, material: OpenDocument) => void]>([
    ["an open document is edited", (_checks, material) => { material.content = structuredClone(material.content); }],
    ["its result is dropped", (checks) => { checks.forget(); }],
  ])("checks again when %s while storage is asked", async (_change, change) => {
    const material = rock(), host = createHost();
    const checks = setup([material], [WAVE], { [WAVE.path]: () => createDefaultMaterialFunctionDocument("Wave") }, host);
    await checks.check();
    host.onAsk = () => { host.onAsk = () => {}; change(checks, material); };
    expect((await checks.check())[0]!.content).toBe(material.content);
    expect(checked).toHaveBeenCalledTimes(2);
  });

  it("keeps a check that read no file without asking storage, whatever its storage", async () => {
    for (const strongRoots of [[], ["project"]]) {
      checked.mockClear();
      const host = { ...createHost(), strongRoots }, checks = setup([hero()], [WAVE], {}, host);
      await checks.check();
      await checks.check();
      expect(checked).toHaveBeenCalledTimes(1);
      expect(host.asked).toEqual([]);
    }
  });

  it("checks again after a check that threw, or whose documents changed until its last round", async () => {
    const documents = [hero(), rock()];
    let edits = 3;
    const checks = setup(documents, [WAVE], { [WAVE.path]: () => {
      if (edits-- > 0) documents[0]!.content = { ...MISMATCH } as never;
      return createDefaultMaterialFunctionDocument("Wave");
    } });
    checked.mockRejectedValueOnce(new Error("unreadable"));
    await expect(checks.check()).rejects.toThrow("unreadable");
    await checks.check();
    expect(checked).toHaveBeenCalledTimes(1 + 3);
    await checks.check();
    expect(checked).toHaveBeenCalledTimes(1 + 3 + 1);
    await checks.check();
    expect(checked).toHaveBeenCalledTimes(1 + 3 + 1);
  });
});
