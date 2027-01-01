import { createActor, type GraphClassMember, type SerializedGraph, type SerializedScene } from "@haptic/core";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { afterEach, expect, it, vi } from "vitest";
import type { ProjectService } from "./project-service";

/*
 * Changing how names are shown changes no behaviour. The label functions stand behind a switch that puts a word in
 * front of every label, as if the function had been changed: a project built and saved with the old labels then plays
 * the same with the new ones, before anything is saved and after only its Code asset is. Each label function is an editor
 * started anew, whose modules remember nothing of the other's.
 */
const labels = vi.hoisted(() => ({ word: "" }));
vi.mock("@haptic/core", async (original) => (await import("../testing/label-switch")).withLabelSwitch(await original(), labels));

const FIGHTER = `export default class Fighter extends Actor {
  maxHP = 100;
  armorHP = 0;
  onHit = new EventDispatcher<[newHP: number, fromNPC: string]>();
  _told = false;

  takeHP(byHP: number): number {
    this.maxHP -= byHP;
    return this.maxHP;
  }

  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    if (this.armorHP > 0 && !this._told) {
      this._told = true;
      this.log("armor", this.armorHP);
    }
  }
}
`;
const SHIELD = `export default class Shield extends ActorComponent {
  maxHP = 10;

  override beginPlay() {
    super.beginPlay();
    this.log("shield", this.maxHP);
  }
}
`;
const FIGHTER_PATH = "assets/Fighter.code.hasset", CHAMPION_PATH = "assets/Champion.class.hasset";
/** What two Champions, a guard with two Shields and the Timeline track log, whatever the labels. */
const PLAYED = ["20", "wolf", "20", "170", "wolf", "170", "shield 77", "shield 66", "armor 5"];

let opened: ProjectService[] = [];
afterEach(async () => {
  for (const service of opened) await service.closeProject();
  opened = [];
});

/** The editor's modules, loaded anew, with `word` in front of every label they show. */
async function startEditor(word: string) {
  vi.resetModules();
  labels.word = word;
  return {
    ...await import("./project-service"), ...await import("./graph-hydration"), ...await import("./script-compiler"),
    ...await import("../lib/class-asset-lookup"), ...await import("../lib/class-member-nodes"), ...await import("../lib/logic-graph-document"),
    ...await import("../lib/class-members"), ...await import("../lib/class-event-nodes"), ...await import("../testing/run-project-scene"),
  };
}

async function openProject(storage: MemoryStorageAdapter, word = "") {
  const editor = await startEditor(word);
  const { ProjectService, runProjectScene, hydrateSerializedGraphForEditor, classParentLookup, collectClassHeaderGraphs, withEngineClassGraphs, classIdForGraphPath } = editor;
  const service = new ProjectService(storage);
  opened.push(service);
  const { document } = await service.loadCurrentProject();
  await service.extensions.refresh({}, true);
  const scenePath = document.scenes[0]!;
  const play = async () => {
    const { problems, logs } = await runProjectScene({ project: service, document, scenePath, ticks: 3, extensions: true });
    expect(problems).toEqual([]);
    return logs;
  };
  /** A graph as the canvas of the Class shows it. */
  const canvas = (graph: SerializedGraph, classId = "Champion") => {
    const assets = service.registry!.list();
    return hydrateSerializedGraphForEditor(graph, undefined, {
      classId, parentOf: classParentLookup(assets), otherClassGraphs: withEngineClassGraphs(collectClassHeaderGraphs({ assets, classIdForPath: classIdForGraphPath })),
    });
  };
  /** A member of Fighter as the palette offers it, from the registry's header. */
  const member = (id: string): GraphClassMember =>
    collectClassHeaderGraphs({ assets: service.registry!.list(), classIdForPath: classIdForGraphPath }).Fighter!.members!.find((entry) => entry.id === id)!;
  return { editor, service, document, scenePath, play, canvas, member };
}

/**
 * Champion, a graph Class extending Fighter: it binds On Hit, calls Take HP with 30, calls On Hit with what that
 * returned (a wire) and "wolf" (typed), and prints both values and Max HP as it hears them.
 */
function championGraph({ editor, canvas, member }: Awaited<ReturnType<typeof openProject>>): SerializedGraph {
  const { addCallFunctionNode, addDispatcherNodes, addVariableAccessNode, dispatcherEventNodeData } = editor;
  const onHit = member("code:onHit");
  const as = (id: string) => ({ classId: "Fighter", idFactory: () => id });
  const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data: { __nodeType: type, ...data } });
  let graph: SerializedGraph = { nodes: [
    node("begin", "flow.event.beginPlay"), node("heard", "flow.event.custom", dispatcherEventNodeData(onHit, "Heard")),
    ...["log-hp", "log-npc", "log-max"].map((id) => node(id, "debug.print")),
  ], edges: [], members: [], classDefaults: { "code:maxHP": 200 } };
  graph = addDispatcherNodes(graph, onHit, "bind", as("bind"));
  graph = addCallFunctionNode(graph, member("code:takeHP"), as("take"));
  graph = addDispatcherNodes(graph, onHit, "call", as("hit"));
  graph = addVariableAccessNode(graph, member("code:maxHP"), "get", as("max"));
  graph = canvas(graph);
  // Wires go from pin to pin and a typed value sits on its pin, each found by the name it shows.
  const pin = (id: string, name: string) => {
    const pins = graph.nodes.find((entry) => entry.id === id)!.data.__pins as Array<{ id: string; name: string }>;
    return pins.find((entry) => entry.name === name || entry.id === name)!.id;
  };
  const typed = (id: string, name: string, value: unknown) => { graph.nodes.find((entry) => entry.id === id)!.data[`default:${pin(id, name)}`] = value; };
  typed("take", "By HP", 30);
  typed("hit", "From NPC", "wolf");
  const wire = (source: string, out: string, target: string, into: string) =>
    ({ id: `${source}:${out}:${target}`, source, sourceHandle: pin(source, out), target, targetHandle: pin(target, into) });
  return { ...graph, edges: [
    wire("begin", "execOut", "bind", "execIn"), wire("heard", "OutputDelegate", "bind", "event"), wire("bind", "execOut", "take", "execIn"),
    wire("take", "execOut", "hit", "execIn"), wire("take", "Return Value", "hit", "New HP"),
    wire("heard", "execOut", "log-hp", "execIn"), wire("heard", "New HP", "log-hp", "value"),
    wire("log-hp", "execOut", "log-npc", "execIn"), wire("heard", "From NPC", "log-npc", "value"),
    wire("log-npc", "execOut", "log-max", "execIn"), wire("max", "value", "log-max", "value"),
  ] };
}

/** The project, saved: two Champions (one with its own Max HP, one with a Timeline track on Armor HP) and a guard. */
async function buildProject() {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Labels");
  const project = await openProject(storage);
  const { service, scenePath } = project;
  await service.saveDocument("code", FIGHTER_PATH, { source: FIGHTER }, { parentClass: "Actor" });
  await service.saveDocument("code", "assets/Shield.code.hasset", { source: SHIELD }, { parentClass: "ActorComponent" });
  await service.saveDocument("graph", CHAMPION_PATH, championGraph(project), { parentClass: "Fighter" });
  const shieldGuid = service.registry!.getByPath("assets/Shield.code.hasset")!.header.guid;
  const scene = await service.loadDocument("scene", scenePath) as SerializedScene;
  await service.saveDocument("scene", scenePath, { ...scene,
    actors: [
      { ...createActor("placed", "Placed", { classId: "Champion" }), variables: { "code:maxHP": 50 } },
      createActor("plain", "Plain", { classId: "Champion" }),
      { ...createActor("guard", "Guard", { classId: "Actor" }), components: [
        { id: "shield", classId: "Shield", properties: {}, variables: { "code:maxHP": 77 }, overrideKeys: ["var:code:maxHP"] },
        { id: "coded", classId: "CodeComponent", properties: { codeGuid: shieldGuid }, variables: { "code:maxHP": 66 } },
      ] },
    ],
    timelineClips: [{
      id: "raise", name: "Raise Armor", length: 1, frameRate: 30, loopMode: "once", autoPlay: true, playRate: 1, whenFinished: "keep", eventTracks: [],
      objects: [{ id: "raise-plain", actorId: "plain", tracks: [{
        id: "raise-armor", target: { kind: "variable", property: "code:armorHP" }, valueType: "float",
        keys: [{ id: "k0", Time: 0, Value: 5, ArriveTangent: 0, LeaveTangent: 0, Interpolation: "linear" }],
      }] }],
    }],
  } as SerializedScene);
  return { storage, ...project };
}

it("plays the same once names are shown another way, with nothing saved, then with only the Code asset saved", async () => {
  const built = await buildProject();
  expect(await built.play()).toEqual(PLAYED);
  const saved = await built.service.loadDocument("graph", CHAMPION_PATH) as SerializedGraph;
  /** What a graph holds on its pins: its wires, and every typed value by the pin it is on. */
  const held = (graph: SerializedGraph) => ({
    edges: graph.edges.map(({ source, sourceHandle, target, targetHandle }) => [source, sourceHandle, target, targetHandle]),
    typed: graph.nodes.map(({ id, data }) => [id, Object.entries(data).filter(([key]) => key.startsWith("default:"))]),
  });
  expect(held(saved).edges).toHaveLength(11);

  const reopened = await openProject(built.storage, "Shown");
  expect(await reopened.play()).toEqual(PLAYED);
  // Every name the Code assets' members are shown by is another one now.
  expect([reopened.member("code:takeHP"), ...reopened.member("code:takeHP").pins!, ...reopened.member("code:onHit").pins!].map((row) => row.name))
    .toEqual(expect.arrayContaining(["Shown Take HP", "Shown By HP", "Shown New HP", "Shown From NPC"]));
  expect(held(reopened.canvas(saved))).toEqual(held(saved));

  await reopened.service.saveDocument("code", FIGHTER_PATH, await reopened.service.loadDocument("code", FIGHTER_PATH));
  expect(await reopened.play()).toEqual(PLAYED);
  const canvas = reopened.canvas(await reopened.service.loadDocument("graph", CHAMPION_PATH) as SerializedGraph);
  expect(held(canvas)).toEqual(held(saved));
  const hit = canvas.nodes.find((node) => node.id === "hit")!.data.__pins as Array<{ name: string }>;
  expect(hit.map((pin) => pin.name)).toEqual(expect.arrayContaining(["Shown New HP", "Shown From NPC"]));
}, 30_000);

it("runs a graph Class's custom event through its Call, its override, Call Parent and a Create Event once names are shown another way", async () => {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Events");
  const { editor, service, scenePath, play, canvas } = await openProject(storage);
  const at = { position: { x: 0, y: 0 } };
  const print = (id: string, value?: string) => ({ id, type: "debug.print", ...at, data: { __nodeType: "debug.print", ...(value ? { "default:value": value } : {}) } });
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id: `${source}:${sourceHandle}:${target}`, source, sourceHandle, target, targetHandle });
  // Base declares On Told, which prints what it is told, and the dispatcher On Ring.
  const word = { id: "word", name: "Word", typeId: "string", direction: "out" as const };
  let base = editor.addClassMember({ nodes: [], edges: [], members: [] }, "event", "On Told", () => "told");
  base = editor.patchClassMember(base, "told", { pins: [word] }, "Base");
  base = { ...base, nodes: [...base.nodes, print("heard")], edges: [wire("told", "execOut", "heard", "execIn"), wire("told", "word", "heard", "value")],
    members: [...base.members!, { id: "ring", kind: "dispatcher", name: "On Ring", pins: [{ ...word, direction: "in" }] }] };
  await service.saveDocument("graph", "assets/Base.class.hasset", canvas(base, "Base"), { parentClass: "Actor" });
  // Child overrides it with a line of its own before Call Parent, tells itself, and is told once more when On Ring fires.
  const told = base.members!.find((entry) => entry.id === "told")!, ring = base.members!.find((entry) => entry.id === "ring")!;
  let child: SerializedGraph = { nodes: [{ id: "begin", type: "flow.event.beginPlay", ...at, data: { __nodeType: "flow.event.beginPlay" } }, print("own", "child")], edges: [], members: [] };
  child = editor.ensureEventNodeOnGraph(child, "flow.event.custom", { name: told.name, pins: told.pins, eventQualifier: "Inherited", eventId: "told", idFactory: () => "mine" });
  child = editor.ensureCallParentForEvent(child, { eventNodeId: "mine", eventType: "flow.event.custom", eventName: told.name, parentEventId: "told", parentClassId: "Base" });
  const parentCall = child.nodes.find((node) => node.type === "flow.event.callParent")!.id;
  const on = (id: string) => ({ classId: "Base", idFactory: () => id });
  child = editor.addCallEventNode(child, told, on("call"));
  child = editor.addDispatcherNodes(child, ring, "bind", on("bind"));
  child = editor.addDispatcherNodes(child, ring, "call", on("fire"));
  child = { ...child, nodes: [...child.nodes, { id: "made", type: "flow.delegate.create", ...at, data: { ...editor.createEventNodeData([word]), memberKind: "event", memberId: "told", memberName: told.name, classId: "Base", implicitSelf: true } }] };
  const valued = { call: { "default:word": "hello" }, fire: { "default:word": "ring" } } as Record<string, object>;
  child = { ...child, nodes: child.nodes.map((node) => ({ ...node, data: { ...node.data, ...valued[node.id] } })), edges: [
    wire("mine", "execOut", "own", "execIn"), wire("own", "execOut", parentCall, "execIn"), wire("mine", "word", parentCall, "word"),
    wire("begin", "execOut", "call", "execIn"), wire("call", "execOut", "bind", "execIn"), wire("made", "event", "bind", "event"), wire("bind", "execOut", "fire", "execIn"),
  ] };
  await service.saveDocument("graph", "assets/Child.class.hasset", canvas(child, "Child"), { parentClass: "Base" });
  const scene = await service.loadDocument("scene", scenePath) as SerializedScene;
  await service.saveDocument("scene", scenePath, { ...scene, actors: [createActor("child", "Child", { classId: "Child" })] });
  const expected = ["child", "hello", "child", "ring"];
  expect(await play()).toEqual(expected);

  const reopened = await openProject(storage, "Shown");
  expect(await reopened.play()).toEqual(expected);
  const shown = reopened.canvas(await reopened.service.loadDocument("graph", "assets/Child.class.hasset") as SerializedGraph, "Child");
  // The Call reads by the new label; what it runs is the stored name.
  expect(shown.nodes.find((node) => node.id === "call")!.data).toMatchObject({ title: "Call Shown On Told", name: "On Told" });
}, 30_000);

it("still runs an event placed without a member through its Call, once names are shown another way and it is bound", async () => {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Bound");
  const { editor, service, scenePath, play, canvas } = await openProject(storage);
  const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data: { __nodeType: type, ...data } });
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id: `${source}:${sourceHandle}:${target}`, source, sourceHandle, target, targetHandle });
  const ring: GraphClassMember = { id: "ring", kind: "dispatcher", name: "On Ring", pins: [{ id: "word", name: "Word", typeId: "string", direction: "in" }] };
  let graph: SerializedGraph = { nodes: [
    node("begin", "flow.event.beginPlay"), node("heard", "flow.event.custom", { name: "Heard It", title: "Event Heard It", pins: [] }), node("print", "debug.print", { "default:value": "heard" }),
  ], edges: [], members: [ring] };
  graph = editor.addCallEventNode(graph, { id: "heard", name: "Heard It", pins: [] }, { classId: "Bell", idFactory: () => "call" });
  graph = editor.addDispatcherNodes(graph, ring, "bind", { classId: "Bell", idFactory: () => "bind" });
  graph = { ...graph, edges: [wire("begin", "execOut", "call", "execIn"), wire("heard", "execOut", "print", "execIn")] };
  const path = "assets/Bell.class.hasset";
  await service.saveDocument("graph", path, canvas(graph, "Bell"), { parentClass: "Actor" });
  const scene = await service.loadDocument("scene", scenePath) as SerializedScene;
  await service.saveDocument("scene", scenePath, { ...scene, actors: [createActor("bell", "Bell", { classId: "Bell" })] });
  expect(await play()).toEqual(["heard"]);

  const reopened = await openProject(storage, "Shown");
  const shown = reopened.canvas(await reopened.service.loadDocument("graph", path) as SerializedGraph, "Bell");
  const bound = reopened.editor.adoptBoundEventSignatures({ ...shown, edges: [...shown.edges, wire("call", "execOut", "bind", "execIn"), wire("heard", "OutputDelegate", "bind", "event")] }, "Bell");
  await reopened.service.saveDocument("graph", path, reopened.canvas(bound, "Bell"));
  expect(await reopened.play()).toEqual(["heard"]);
  expect(bound.members!.find((member) => member.id === "heard")).toMatchObject({ name: "Heard It", pins: [{ name: "Word" }] });
}, 30_000);

it("waits for a Code class's async method and reads its result once names are shown another way", async () => {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Waits");
  const { editor, service, scenePath, play, canvas } = await openProject(storage);
  await service.saveDocument("code", "assets/Loader.code.hasset", { source: `export default class Loader extends Actor {
  async loadHP(baseHP: number): Promise<number> {
    await Promise.resolve();
    return baseHP + 7;
  }
}
` }, { parentClass: "Actor" });
  const member = editor.collectClassHeaderGraphs({ assets: service.registry!.list(), classIdForPath: editor.classIdForGraphPath }).Loader!.members!.find((entry) => entry.id === "code:loadHP")!;
  const node = (id: string, type: string) => ({ id, type, position: { x: 0, y: 0 }, data: { __nodeType: type } });
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id: `${source}:${sourceHandle}:${target}`, source, sourceHandle, target, targetHandle });
  let graph: SerializedGraph = { nodes: [node("begin", "flow.event.beginPlay"), node("print", "debug.print")], edges: [], members: [] };
  graph = editor.addCallFunctionNode(graph, member, { classId: "Loader", idFactory: () => "load" });
  graph.nodes.find((entry) => entry.id === "load")!.data["default:code:loadHP:baseHP"] = 3;
  graph = { ...graph, edges: [wire("begin", "execOut", "load", "execIn"), wire("load", "execOut", "print", "execIn"), wire("load", "Return Value", "print", "value")] };
  await service.saveDocument("graph", "assets/User.class.hasset", canvas(graph, "User"), { parentClass: "Loader" });
  const scene = await service.loadDocument("scene", scenePath) as SerializedScene;
  await service.saveDocument("scene", scenePath, { ...scene, actors: [createActor("user", "User", { classId: "User" })] });
  expect(await play()).toEqual(["10"]);
  expect(await (await openProject(storage, "Shown")).play()).toEqual(["10"]);
}, 30_000);
