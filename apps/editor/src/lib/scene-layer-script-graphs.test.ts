import { describe, expect, it } from "vitest";
import { installMinimalProject } from "@haptic/assets/test-support/minimal-project";
import { createDefaultScene, createDefaultSceneLayer, type GraphClassMember, type SerializedGraph } from "@haptic/core";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { paletteClassMemberCategory, type SerializedPin } from "@haptic/graph-ui";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { ProjectService } from "../services/project-service";
import { headerMetaForSave } from "../services/project-document-meta";
import {
  classHierarchyFromParentOf,
  classMemberSymbolsFromGraphs,
  hydrateSerializedGraphForEditor,
  knownClassIdSet,
  scriptPaletteNodes,
  scriptPinCompatibility,
  validateSerializedGraph,
} from "../services/graph-validation";
import { compileGraphDocuments } from "../services/script-compiler";
import { classParentLookup } from "./class-asset-lookup";
import { createSceneLayerScriptGraphsSelector, embeddedScriptGraphs } from "./scene-layer-script-graphs";

const registry = createDefaultNodeRegistry();
const parentOf = classParentLookup([]);
const rule = scriptPinCompatibility(classHierarchyFromParentOf(parentOf));

const SCORE: GraphClassMember = { id: "score", kind: "variable", name: "Score", typeId: "int" };
const SHOW: GraphClassMember = {
  id: "show", kind: "function", name: "Show Message",
  pins: [{ name: "Text", typeId: "string", direction: "in" }],
};
const script = (members: GraphClassMember[]): SerializedGraph => ({ nodes: [], edges: [], members });
const layerContent = (members: GraphClassMember[], name = "Hud") => ({ ...createDefaultSceneLayer(), name, script: script(members) });

/** A saved Scene Layer as the registry lists it, with the header meta a save writes. */
const savedLayer = (guid: string, name: string, members: GraphClassMember[]) => ({
  path: `assets/${name}.scenelayer.hasset`,
  header: { guid, type: "SceneLayer", name, payload: headerMetaForSave("SceneLayer", layerContent(members, name)) },
});

const output = (classId: string): SerializedPin => ({
  id: "out", name: "Layer", kind: "data", direction: "out", type: { kind: "objectRef", classId },
});

describe("Scene Layer Script graphs", () => {
  it("knows which functions of a layer wait, from its header and from its open tab, and keeps a Scene's through a NavMesh bake", async () => {
    const fn = (id: string, name: string): GraphClassMember => ({ id, kind: "function", name, pins: [] });
    const chain = (...nodes: SerializedGraph["nodes"]) => ({ nodes, edges: nodes.slice(1).map((node, index) => ({ id: `e${index}`, source: nodes[index]!.id, sourceHandle: "execOut", target: node.id, targetHandle: "execIn" })) });
    const at = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
    const waiting: SerializedGraph = {
      nodes: [], edges: [], members: [fn("fade", "Fade In"), fn("both", "Fade Both"), fn("say", "Say")],
      functionGraphs: {
        fade: chain(at("wait", "timers.delay")), say: chain(at("log", "debug.log")),
        both: chain(at("call", "functions.call", { classId: "Widget", memberId: "slide", functionName: "Slide", pins: [] })),
      },
    };
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Waits.hproject");
    await installMinimalProject(storage);
    const project = new ProjectService(storage);
    await project.loadCurrentProject();
    await project.saveDocument("scene-layer", "assets/Hud.scenelayer.hasset", { ...createDefaultSceneLayer(), script: waiting });
    await project.saveDocument("scene", "assets/Room.scene.hasset", { ...createDefaultScene(), script: waiting });
    await project.writeSceneNavmeshChunk("assets/Room.scene.hasset", new Uint8Array([1, 2, 3]), { ...createDefaultScene(), script: waiting } as unknown as Record<string, unknown>);
    const facts = (graph: SerializedGraph | undefined) => graph?.members?.map(({ name, async: waits, calls }) => [name, waits ?? false, calls?.map((call) => call.name) ?? []]);
    const known = [["Fade In", true, []], ["Fade Both", false, ["Slide"]], ["Say", false, []]];
    const assets = project.registry!.list(), hud = assets.find((asset) => asset.header.type === "SceneLayer")!, room = assets.find((asset) => asset.path === "assets/Room.scene.hasset")!;
    const graphs = embeddedScriptGraphs(assets, []);
    expect(facts(graphs[`SceneLayer:${hud.header.guid}`])).toEqual(known);
    expect(facts(graphs[`Scene:${room.header.guid}`])).toEqual(known);
    const open = [{ ref: { kind: "scene-layer", path: hud.path }, content: { ...createDefaultSceneLayer(), script: waiting } }];
    expect(facts(createSceneLayerScriptGraphsSelector()(assets, open).graphs[`SceneLayer:${hud.header.guid}`])).toEqual(known);
  });

  it("reads each saved layer's script members from its header, and lists a layer saved without them as a class with none", () => {
    const select = createSceneLayerScriptGraphsSelector();
    const bare = { path: "assets/Old.scenelayer.hasset", header: { guid: "old", type: "SceneLayer", name: "Old", payload: {} } };
    const result = select([savedLayer("hud", "Hud", [SCORE, SHOW]), bare], []);
    expect(Object.keys(result.graphs)).toEqual(["SceneLayer:hud", "SceneLayer:old"]);
    expect(result.names).toEqual({ "SceneLayer:hud": "Hud", "SceneLayer:old": "Old" });
    expect(result.graphs["SceneLayer:old"]!.members ?? []).toEqual([]);
    expect(result.graphs["SceneLayer:hud"]!.members?.map((member) => [member.kind, member.name])).toEqual([
      ["function", "Show Message"],
      ["variable", "Score"],
    ]);
  });

  it("keeps its result while an open layer's edits leave the script members alone, and rebuilds on a member change", () => {
    const select = createSceneLayerScriptGraphsSelector();
    const assets = [savedLayer("hud", "Hud", [SCORE])];
    const open = (content: unknown) => [{ ref: { kind: "scene-layer", path: "assets/Hud.scenelayer.hasset" }, content }];
    const first = select(assets, open(layerContent([SCORE])));
    // A Design edit: an actor added and the canvas changed, members as before.
    const designed = { ...layerContent([SCORE]), actors: [{ id: "panel", name: "Panel", components: [] }], physicsEnabled: true };
    expect(select(assets, open(designed))).toBe(first);
    const added = select(assets, open(layerContent([SCORE, SHOW])));
    expect(added).not.toBe(first);
    expect(added.graphs["SceneLayer:hud"]!.members?.map((member) => member.name)).toEqual(["Show Message", "Score"]);
    const renamed = select(assets, open(layerContent([{ ...SCORE, name: "Points" }, SHOW])));
    expect(renamed.graphs["SceneLayer:hud"]!.members?.map((member) => member.name)).toEqual(["Show Message", "Points"]);
  });

  it("writes the summary on save and reads it back from the registry without opening the layer", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Layers.hproject");
    await installMinimalProject(storage);
    const service = new ProjectService(storage);
    await service.loadCurrentProject();
    await service.saveDocument("scene-layer", "assets/Hud.scenelayer.hasset", layerContent([SCORE, SHOW]));
    const reopened = new ProjectService(storage);
    await reopened.loadCurrentProject();
    const asset = reopened.registry!.getByPath("assets/Hud.scenelayer.hasset")!;
    const graphs = createSceneLayerScriptGraphsSelector()(reopened.registry!.list(), []).graphs;
    expect(graphs[`SceneLayer:${asset.header.guid}`]!.members?.map((member) => member.name)).toEqual(["Show Message", "Score"]);
  });
});

describe("Create Scene Layer of a layer without a script", () => {
  it("validates with its Layer typed as the picked layer's class, which the selector always lists", () => {
    const node = (id: string, type: string, data: Record<string, unknown>) => ({ id, type, position: { x: 0, y: 0 }, data });
    const graph: SerializedGraph = {
      nodes: [
        node("begin", "flow.event.beginPlay", {}),
        node("create", "scene-layer.create", { "default:asset": "plain" }),
        node("remove", "scene-layer.remove", {}),
      ],
      edges: [
        { id: "x1", source: "begin", sourceHandle: "execOut", target: "create", targetHandle: "execIn" },
        { id: "x2", source: "create", sourceHandle: "execOut", target: "remove", targetHandle: "execIn" },
        { id: "d1", source: "create", sourceHandle: "out", target: "remove", targetHandle: "layer" },
      ],
    };
    const plain = { path: "assets/Plain.scenelayer.hasset", header: { guid: "plain", type: "SceneLayer", name: "Plain", payload: headerMetaForSave("SceneLayer", createDefaultSceneLayer()) } };
    const { graphs } = createSceneLayerScriptGraphsSelector()([plain], []);
    const diagnostics = validateSerializedGraph(graph, {
      assetGuid: "player", graphId: "main", classId: "Player", parentOf,
      hierarchy: classHierarchyFromParentOf(parentOf),
      members: classMemberSymbolsFromGraphs({ ...graphs, Player: graph }, { parentOf }),
      knownClassIds: knownClassIdSet(parentOf, [...Object.keys(graphs), "Player"]),
    });
    expect(diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
  });
});

describe("Scene Layer Script members in Add Node", () => {
  const layers = createSceneLayerScriptGraphsSelector()([
    savedLayer("hud", "Hud", [SCORE, SHOW]),
    savedLayer("pause", "Pause", [{ id: "paused", kind: "variable", name: "Paused", typeId: "bool" }]),
  ], []);

  it("lists a dragged layer's script variables and functions as Class members, and not another layer's", () => {
    const nodes = scriptPaletteNodes(registry, { classId: "Player", parentClass: "Actor", parentOf, graph: script([]), otherClassGraphs: layers.graphs });
    const category = (id: string) => {
      const node = nodes.find((entry) => entry.id === id);
      expect(node, id).toBeDefined();
      return paletteClassMemberCategory(node!, output("SceneLayer:hud"), rule);
    };
    expect(category("variables.get:SceneLayer:hud:Score")).toBe("Class Variables");
    expect(category("variables.set:SceneLayer:hud:Score")).toBe("Class Variables");
    expect(category("functions.call:SceneLayer:hud:Show Message")).toBe("Class Functions");
    expect(category("variables.get:SceneLayer:pause:Paused")).toBeUndefined();
    // They need the layer as their Target.
    const call = nodes.find((entry) => entry.id === "functions.call:SceneLayer:hud:Show Message")!;
    expect(call.defaultData).toMatchObject({ classId: "SceneLayer:hud", implicitSelf: false });
  });

  it("gives the layer's own script its members once, as its own", () => {
    const nodes = scriptPaletteNodes(registry, {
      classId: "SceneLayer:hud", parentClass: "SceneLayer", parentOf, graph: script([SCORE, SHOW]), otherClassGraphs: layers.graphs,
    });
    const ids = nodes.map((entry) => entry.id).filter((id) => id.includes("Score") || id.includes("Show Message"));
    expect(new Set(ids).size).toBe(ids.length);
    expect(nodes.find((entry) => entry.id === "functions.call:SceneLayer:hud:Show Message")?.defaultData).toMatchObject({ implicitSelf: true });
    expect(nodes.find((entry) => entry.id === "variables.get:SceneLayer:hud:Score")?.defaultData).toMatchObject({ implicitSelf: true });
  });

  it("validates a graph that calls the layer script and reads and writes its variable through Create Scene Layer", () => {
    const node = (id: string, type: string, data: Record<string, unknown>) => ({ id, type, position: { x: 0, y: 0 }, data });
    const memberData = { classId: "SceneLayer:hud", implicitSelf: false };
    const graph: SerializedGraph = {
      nodes: [
        node("begin", "flow.event.beginPlay", {}),
        node("create", "scene-layer.create", { "default:asset": "hud" }),
        node("show", "functions.call", { ...memberData, memberId: SHOW.id, functionName: "Show Message", pins: SHOW.pins }),
        node("set", "variables.set", { ...memberData, variableName: "Score", variableId: "score", typeId: "int", scope: "member" }),
        node("get", "variables.get", { ...memberData, variableName: "Score", variableId: "score", typeId: "int", scope: "member" }),
      ],
      edges: [
        { id: "x1", source: "begin", sourceHandle: "execOut", target: "create", targetHandle: "execIn" },
        { id: "x2", source: "create", sourceHandle: "execOut", target: "show", targetHandle: "execIn" },
        { id: "x3", source: "show", sourceHandle: "execOut", target: "set", targetHandle: "execIn" },
        { id: "d1", source: "create", sourceHandle: "out", target: "show", targetHandle: "target" },
        { id: "d2", source: "create", sourceHandle: "out", target: "set", targetHandle: "target" },
        { id: "d3", source: "create", sourceHandle: "out", target: "get", targetHandle: "target" },
        { id: "d4", source: "get", sourceHandle: "value", target: "set", targetHandle: "value" },
      ],
    };
    const errors = (graphs: Record<string, SerializedGraph>) => validateSerializedGraph(graph, {
      assetGuid: "player", graphId: "main", classId: "Player", parentOf,
      hierarchy: classHierarchyFromParentOf(parentOf),
      members: classMemberSymbolsFromGraphs(graphs, { parentOf }),
      knownClassIds: knownClassIdSet(parentOf, Object.keys(graphs)),
    }).filter((entry) => entry.severity === "error").map((entry) => entry.code);
    expect(errors({ ...layers.graphs, Player: graph })).toEqual([]);
    // Without the layer's class the picked layer types Create Scene Layer's output with an unknown class.
    expect(errors({ Player: graph })).toContain("member.unknown_class");
    // Without the layer's script the same members are missing.
    expect(errors({ Player: graph }).length).toBeGreaterThan(0);
    // Play and export compile the layer's script as its `SceneLayer:<guid>` class beside the caller.
    const bundles = compileGraphDocuments([
      { path: "assets/Hud.scenelayer.hasset", classId: "SceneLayer:hud", className: "Hud", parentClassId: "SceneLayer", content: script([SCORE, SHOW]) },
      { path: "assets/Player.class.hasset", classId: "Player", parentClassId: "Actor", content: graph },
    ]);
    const player = bundles.find((bundle) => bundle.classId === "Player")!;
    expect(player.source).toContain('ctx.invokeFunction(');
    expect(player.source).toContain('"Show_Message"');
    expect(player.source).toContain('ctx.$getVariableFrom(');
  });
});

describe("Self in a class's own graph", () => {
  const parents: Record<string, string> = { Item: "SceneLayerActor", "SceneLayer:hud": "SceneLayer", "Scene:main": "Scene",
    Spin: "ActorComponent", Rules: "GameInstance", Save: "Object", Patrol: "BTTask", Portal: "SceneStreamingActor" };
  const ownParentOf = (id: string) => parents[id] ?? parentOf(id);
  const paletteOf = (classId: string, members: GraphClassMember[] = []) =>
    scriptPaletteNodes(registry, { classId, parentClass: parents[classId], parentOf: ownParentOf, graph: script(members) });
  const targetsOf = (classId: string, id: string) =>
    paletteOf(classId, [SCORE]).find((node) => node.id === id)!.pins!.filter((pin) => pin.id === "target").length;

  it("reads and writes an engine variable the class inherits without a Target, as its own", () => {
    expect(targetsOf("Item", "variables.get:Item:Score")).toBe(0);
    expect(targetsOf("Item", "variables.get:SceneLayerActor:Item Index")).toBe(0);
    expect(targetsOf("Scene:main", "variables.set:Scene:Gravity")).toBe(0);
    // Another object's still needs one, also when it is of the class's own parent.
    expect(targetsOf("Item", "variables.get:target:SceneLayerActor:Item Index")).toBe(1);
    expect(targetsOf("Item", "variables.get:LayerCamera:Camera Zoom")).toBe(1);
  });

  it("places Set Gravity in a Scene's Script as a node that validates and writes the Scene itself", () => {
    const row = paletteOf("Scene:main").find((node) => node.id === "variables.set:Scene:Gravity")!;
    const graph: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "set", type: row.nodeType!, position: { x: 0, y: 0 }, data: { ...row.defaultData } },
      ],
      edges: [{ id: "x", source: "begin", sourceHandle: "execOut", target: "set", targetHandle: "execIn" }],
    };
    expect(validateSerializedGraph(graph, {
      assetGuid: "main", graphId: "main", classId: "Scene:main", parentOf: ownParentOf, hierarchy: classHierarchyFromParentOf(ownParentOf),
      members: classMemberSymbolsFromGraphs({ "Scene:main": graph }, { parentOf: ownParentOf }),
      knownClassIds: knownClassIdSet(ownParentOf, ["Scene:main"]),
    }).filter((entry) => entry.severity === "error")).toEqual([]);
    const [bundle] = compileGraphDocuments([
      { path: "assets/Main.scene.hasset", classId: "Scene:main", className: "Main", parentClassId: "Scene", content: graph },
    ]);
    expect(bundle!.source).toContain('ctx.$setVariableOn(ctx.self, "gravity", ');
  });

  const selfClassIn = (classId: string) => {
    const type = paletteOf(classId).find((node) => node.id === "actor.getSelf")!.pins![0]!.type;
    return type.kind === "objectRef" ? type.classId : type.kind;
  };

  it("types Get Self as the graph's own class, or as the actor a Behaviour Tree node or Animation Graph runs on", () => {
    for (const classId of ["Item", "SceneLayer:hud", "Scene:main", "Spin", "Rules", "Save", "Portal"]) expect(selfClassIn(classId), classId).toBe(classId);
    for (const classId of ["Patrol", "Walk"]) expect(selfClassIn(classId), classId).toBe("Actor");
  });

  it("lets a Scene Layer's Script close itself with Get Self, and refuses it where an Actor goes", () => {
    const pinOf = (id: string, pinId: string) => paletteOf("SceneLayer:hud").find((node) => node.id === id)!.pins!.find((pin) => pin.id === pinId)!;
    const own = scriptPinCompatibility(classHierarchyFromParentOf(ownParentOf));
    expect(own(pinOf("actor.getSelf", "out"), pinOf("scene-layer.remove", "layer"))).toBe(true);
    expect(own(pinOf("actor.getSelf", "out"), pinOf("actor.destroy", "target"))).toBe(false);

    const wired = (type: string, pinId: string, data: Record<string, unknown> = {}): SerializedGraph => ({
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        // Saved with an Actor output: the pin follows the graph's class, not what it was saved with.
        { id: "self", type: "actor.getSelf", position: { x: 0, y: 0 }, data: { __pins: registry.get("actor.getSelf")!.pins({}) } },
        { id: "act", type, position: { x: 0, y: 0 }, data },
      ],
      edges: [
        { id: "x", source: "begin", sourceHandle: "execOut", target: "act", targetHandle: "execIn" },
        { id: "d", source: "self", sourceHandle: "out", target: "act", targetHandle: pinId },
      ],
    });
    const errors = (classId: string, graph: SerializedGraph) => validateSerializedGraph(graph, {
      assetGuid: "hud", graphId: "main", classId, parentOf: ownParentOf, hierarchy: classHierarchyFromParentOf(ownParentOf),
    }).filter((entry) => entry.severity === "error").map((entry) => entry.code);
    expect(errors("SceneLayer:hud", wired("scene-layer.remove", "layer"))).toEqual([]);
    expect(errors("SceneLayer:hud", wired("actor.destroy", "target"))).toEqual(["type.mismatch"]);
    expect(errors("Item", wired("actor.destroy", "target"))).toEqual([]);
    // A streaming actor's own class goes where the engine class it extends does, without a Cast.
    expect(errors("Portal", wired("sceneStreaming.loadSceneAsync", "target"))).toEqual([]);
    expect(errors("Item", wired("sceneStreaming.loadSceneAsync", "target"))).toEqual(["type.mismatch"]);
    expect(errors("Patrol", wired("transform.setLocation", "target"))).toEqual([]);

    // The canvas keeps a wire into a variable of the class itself, which it drops for a type that does not fit.
    const store = wired("variables.set", "value", { variableName: "Owner", typeId: "object", typeClassId: "SceneLayer", implicitSelf: true });
    const hydrated = hydrateSerializedGraphForEditor(store, registry, { classId: "SceneLayer:hud", parentOf: ownParentOf });
    expect(hydrated.edges.map((edge) => edge.id)).toEqual(["x", "d"]);
  });
});
