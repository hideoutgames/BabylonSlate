import { afterEach, describe, expect, it } from "vitest";
import { type ProjectDocument, type SerializedGraph, type SerializedScene } from "@haptic/core";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { ensureEngineExtensionStorage } from "../lib/engine-extensions";
import { classParentLookup } from "../lib/class-asset-lookup";
import { dispatcherEventNodeData } from "../lib/class-member-nodes";
import { collectClassHeaderGraphs, collectGraphTypeAssets, withEngineClassGraphs } from "../lib/logic-graph-document";
import { runProjectScene } from "../testing/run-project-scene";
import { classMemberSymbolsFromGraphs } from "./graph-class-symbols";
import { defaultNodeRegistry } from "./graph-hydration";
import { validateSerializedGraph } from "./graph-validation";
import { ProjectService } from "./project-service";
import { scriptPaletteNodes } from "./script-palette";
import { classIdForGraphPath } from "./script-compiler";
import { applySpawnVariables, spawnVariableLookup } from "./spawn-variables";

/*
 * The bundled Dialogue extension end to end, as a user builds it: a Dialogue asset, and a project Class whose graph is
 * made of the rows Add Node offers (Create Object picking Dialogue Player, Bind Event to its events, Call its
 * functions, Switch on Dialogue State), played headlessly through the editor's own Play compile and the linked game
 * library. Nothing here stands in for the generated Class, the compiler, the script host or the Dialogue game code.
 */

const DIALOGUE_EXTENSION = "a1e00000-0000-4000-8000-000000000003";
const DIALOGUE_TYPE = `extension.${DIALOGUE_EXTENSION}.dialogue.graph`;
const SPEAKER_TYPE = `extension.${DIALOGUE_EXTENSION}.speaker`;

let open: ProjectService | null = null;
afterEach(async () => {
  await open?.closeProject();
  open = null;
});

async function dialogueProject(): Promise<{ service: ProjectService; document: ProjectDocument }> {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Dialogue");
  const service = new ProjectService(storage);
  open = service;
  service.setEngineExtensionStorage(await ensureEngineExtensionStorage());
  const { document } = await service.loadCurrentProject();
  // This computer trusts the project, so its extension nodes may play.
  await service.extensions.refresh({ [DIALOGUE_EXTENSION]: { enabled: true } }, true);
  return { service, document };
}

type ExtensionNode = { id: string; type: string; fields?: Record<string, unknown> };
const dialogueNode = ({ id, type, fields = {} }: ExtensionNode) => ({ id, type, position: { x: 0, y: 0 }, fields, inputs: {} });
const dialogueWire = (from: string, pin: string, to: string) =>
  ({ id: `${from}-${pin}-${to}`, sourceNodeId: from, sourcePinId: pin, targetNodeId: to, targetPinId: "execIn" });

/** Saves a Speaker and a Dialogue: Start → Say → Choice; the first choice → Trigger Event → End, the second → End. */
async function saveDialogue(service: ProjectService): Promise<string> {
  await service.saveDocument("extension-asset", "assets/Guide.hasset", { name: "Guide", color: [0.25, 0.5, 1, 1] }, { type: SPEAKER_TYPE });
  const guide = service.registry!.getByPath("assets/Guide.hasset")!.header.guid;
  await service.saveDocument("extension-graph", "assets/Lantern.hasset", {
    graph: {
      nodes: [
        dialogueNode({ id: "start", type: "start" }),
        dialogueNode({ id: "greet", type: "say", fields: { speaker: guide, text: "Have you seen my lantern?" } }),
        dialogueNode({ id: "ask", type: "choice", fields: {
          prompt: "Will you help?", choices: [{ id: "yes", text: "Of course, show me where it is" }, { id: "no", text: "Not now" }],
        } }),
        dialogueNode({ id: "quest", type: "triggerEvent", fields: { eventName: "giveQuest", payload: "lantern" } }),
        dialogueNode({ id: "end", type: "end" }),
      ],
      edges: [
        dialogueWire("start", "then", "greet"), dialogueWire("greet", "then", "ask"), dialogueWire("ask", "choices.yes", "quest"),
        dialogueWire("ask", "choices.no", "end"), dialogueWire("quest", "then", "end"),
      ],
    },
  }, { type: DIALOGUE_TYPE });
  return service.registry!.getByPath("assets/Lantern.hasset")!.header.guid;
}

/** What Add Node and the Class graph see of the project: the generated Dialogue Player and Dialogue State included. */
function classContext(service: ProjectService, classId: string, parentClass: string) {
  const assets = service.registry!.list();
  const parents = classParentLookup(assets);
  const parentOf = (id: string) => (id === classId ? parentClass : parents(id));
  const otherClassGraphs = withEngineClassGraphs(collectClassHeaderGraphs({ assets, classIdForPath: classIdForGraphPath }));
  const enums = collectGraphTypeAssets({ assets, openDocuments: [] }).enums;
  return { parentOf, otherClassGraphs, enums };
}

/**
 * Builds a Class graph from Add Node rows, as the canvas does (`paletteCanvasNode`): the row's node type and default
 * data. Rows are found by title, and for members by the Class that declares them.
 */
function graphBuilder(service: ProjectService, classId: string, parentClass: string, members: SerializedGraph["members"]) {
  const context = classContext(service, classId, parentClass);
  const graph: SerializedGraph = { nodes: [], edges: [], members };
  const rows = scriptPaletteNodes(defaultNodeRegistry(), {
    classId, parentClass, graph, otherClassGraphs: context.otherClassGraphs, parentOf: context.parentOf, enums: context.enums,
  });
  const add = (id: string, title: string, data: Record<string, unknown> = {}, owner?: string) => {
    const row = rows.find((entry) => entry.title === title && (owner === undefined || entry.defaultData?.classId === owner));
    if (!row) throw new Error(`Add Node offers no ${title}${owner ? ` of ${owner}` : ""}`);
    const type = row.nodeType ?? row.id;
    graph.nodes.push({ id, type, position: { x: 0, y: 0 }, data: { ...(row.defaultData ?? {}), title: row.nodeTitle ?? row.title, __nodeType: type, ...data } });
    return id;
  };
  /** A custom event with the dispatcher's inputs, as Assign makes it. */
  const handler = (id: string, dispatcher: string, name: string) => {
    const member = context.otherClassGraphs.DialoguePlayer!.members!.find((entry) => entry.kind === "dispatcher" && entry.name === dispatcher)!;
    graph.nodes.push({ id, type: "flow.event.custom", position: { x: 0, y: 0 }, data: dispatcherEventNodeData(member, name) });
    return id;
  };
  /** A wire between two pins; a handle no pin has would be dropped silently, so it throws instead. */
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) => {
    for (const [id, handle, direction] of [[source, sourceHandle, "out"], [target, targetHandle, "in"]] as const) {
      const node = graph.nodes.find((entry) => entry.id === id);
      const pins = node ? defaultNodeRegistry().get(node.type)?.pins(node.data) ?? [] : [];
      if (!pins.some((pin) => pin.id === handle && pin.direction === direction)) throw new Error(`${id} has no ${direction} pin ${handle}`);
    }
    graph.edges.push({ id: `${source}.${sourceHandle}->${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });
  };
  /** Picks a Class on Create Object, which adds its Expose on Spawn inputs; returns the Dialogue input's pin id. */
  const pickClass = (id: string, pickedClass: string) => {
    const node = graph.nodes.find((entry) => entry.id === id)!;
    node.data["default:class"] = pickedClass;
    applySpawnVariables("object.create", node.data, graph, id, spawnVariableLookup({
      classId, members: graph.members, otherClassGraphs: context.otherClassGraphs, parentOf: context.parentOf,
    }));
    const pin = defaultNodeRegistry().get("object.create")!.pins(node.data).find((entry) => entry.name === "Dialogue");
    return pin?.id;
  };
  return { graph, context, add, handler, wire, pickClass };
}

const PLAYER_VARIABLE = { id: "player", kind: "variable" as const, name: "Player", typeId: "object", typeClassId: "DialoguePlayer" };

/**
 * Narrator: Begin Play creates a Dialogue Player with Dialogue set, binds a custom event to each of its events and
 * starts it. The handlers log what they receive and what the getters read, Advance at a line and Choose Option 0 at a
 * choice, and On State Changed switches on Get Dialogue State.
 */
function narratorGraph(service: ProjectService, dialogue: string | null) {
  const builder = graphBuilder(service, "Narrator", "Actor", [PLAYER_VARIABLE]);
  const { add, handler, wire, pickClass } = builder;
  const log = (id: string, message?: string) => add(id, "Log", { category: "Dialogue", ...(message === undefined ? {} : { "default:message": message }) });
  const concat = (id: string, prefix: string) => add(id, "Concat", { "default:a": prefix });
  const player = (id: string) => add(id, "Get Player");
  const call = (id: string, name: string) => add(id, name, {}, "DialoguePlayer");

  add("begin", "Event Begin Play");
  add("create", "Create Object");
  const dialoguePin = pickClass("create", "DialoguePlayer");
  if (dialoguePin && dialogue !== null) builder.graph.nodes.find((node) => node.id === "create")!.data[`default:${dialoguePin}`] = dialogue;
  add("keep", "Set Player");
  wire("begin", "execOut", "create", "execIn");
  wire("create", "execOut", "keep", "execIn");
  wire("create", "object", "keep", "value");

  // Bind Event to each event of the new player, each to a custom event with that event's inputs.
  let previous = "keep";
  for (const [event, name] of [
    ["On Line", "Heard Line"], ["On Choice", "Heard Choice"], ["On Event", "Heard Event"],
    ["On Dialogue Finished", "Heard Finished"], ["On State Changed", "Heard State"],
  ] as const) {
    const bind = add(`bind ${event}`, `Bind Event to ${event}`, {}, "DialoguePlayer");
    wire(previous, "execOut", bind, "execIn");
    wire(player(`player for ${bind}`), "value", bind, "target");
    wire(handler(name, event, name), "OutputDelegate", bind, "event");
    previous = bind;
  }
  call("start", "Start Dialogue");
  wire(previous, "execOut", "start", "exec");
  wire(player("player for start"), "value", "start", "target");
  add("started", "Branch");
  wire("start", "then", "started", "execIn");
  wire("start", "Started", "started", "condition");
  log("log started", "started");
  wire("started", "true", "log started", "execIn");

  // On Line: "<Speaker>: <Text>", what Get Current Text reads, then Advance.
  concat("speaker", "");
  add("colon", "Concat", { "default:b": ": " });
  wire("Heard Line", "Speaker", "colon", "a");
  wire("colon", "out", "speaker", "a");
  wire("Heard Line", "Text", "speaker", "b");
  log("log line");
  wire("Heard Line", "execOut", "log line", "execIn");
  wire("speaker", "out", "log line", "message");
  call("text", "Get Current Text");
  wire(player("player for text"), "value", "text", "target");
  concat("current text", "current text: ");
  wire("text", "Text", "current text", "b");
  log("log text");
  wire("log line", "execOut", "log text", "execIn");
  wire("current text", "out", "log text", "message");
  call("advance", "Advance");
  wire("log text", "execOut", "advance", "exec");
  wire(player("player for advance"), "value", "advance", "target");

  // On Choice: the prompt, the options the event passes and Get Current Options reads, then Choose Option 0.
  concat("prompt", "choice: ");
  wire("Heard Choice", "Prompt", "prompt", "b");
  log("log prompt");
  wire("Heard Choice", "execOut", "log prompt", "execIn");
  wire("prompt", "out", "log prompt", "message");
  add("join passed", "Join", { "default:separator": " | " });
  wire("Heard Choice", "Options", "join passed", "array");
  concat("passed", "options: ");
  wire("join passed", "out", "passed", "b");
  log("log passed");
  wire("log prompt", "execOut", "log passed", "execIn");
  wire("passed", "out", "log passed", "message");
  call("options", "Get Current Options");
  wire(player("player for options"), "value", "options", "target");
  add("join current", "Join", { "default:separator": " | " });
  wire("options", "Options", "join current", "array");
  concat("current options", "current options: ");
  wire("join current", "out", "current options", "b");
  log("log current options");
  wire("log passed", "execOut", "log current options", "execIn");
  wire("current options", "out", "log current options", "message");
  call("choose", "Choose Option");
  wire("log current options", "execOut", "choose", "exec");
  wire(player("player for choose"), "value", "choose", "target");

  // On Event: its name and payload.
  concat("event name", "event: ");
  wire("Heard Event", "Event Name", "event name", "b");
  concat("event payload", "");
  wire("event name", "out", "event payload", "a");
  add("payload", "Concat", { "default:a": " " });
  wire("Heard Event", "Payload", "payload", "b");
  wire("payload", "out", "event payload", "b");
  log("log event");
  wire("Heard Event", "execOut", "log event", "execIn");
  wire("event payload", "out", "log event", "message");

  // On Dialogue Finished: whether it reached its end.
  add("completed", "Branch");
  wire("Heard Finished", "execOut", "completed", "execIn");
  wire("Heard Finished", "Completed", "completed", "condition");
  log("log completed", "finished: completed");
  log("log stopped", "finished: stopped");
  wire("completed", "true", "log completed", "execIn");
  wire("completed", "false", "log stopped", "execIn");

  // On State Changed: Get Dialogue State, compared against each Dialogue State member by Switch on Dialogue State.
  call("state", "Get Dialogue State");
  wire(player("player for state"), "value", "state", "target");
  add("switch", "Switch on Dialogue State");
  wire("Heard State", "execOut", "switch", "execIn");
  wire("state", "State", "switch", "value");
  for (const member of ["Idle", "Line", "Choice", "Event", "Finished"]) {
    log(`log ${member}`, `state: ${member}`);
    wire("switch", `case:${member}`, `log ${member}`, "execIn");
  }
  return { ...builder, dialoguePin };
}

/** Saves `graph` as a project Class, and places one when it is an Actor. */
async function saveClass(service: ProjectService, document: ProjectDocument, classId: string, parentClass: string, graph: SerializedGraph): Promise<string> {
  await service.saveDocument("graph", `assets/${classId}.class.hasset`, graph, { parentClass });
  const scenePath = document.scenes[0]!;
  if (parentClass !== "Actor") return scenePath;
  const scene = await service.loadDocument("scene", scenePath) as SerializedScene;
  await service.saveDocument("scene", scenePath, { ...scene, actors: [...scene.actors, {
    id: classId, name: classId, classId, parentId: null, folderId: null, visible: true, locked: false,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [],
  }] });
  return scenePath;
}

/** The errors Compiler Results lists for a Class graph. */
function compilerErrors(service: ProjectService, classId: string, parentClass: string, graph: SerializedGraph) {
  const context = classContext(service, classId, parentClass);
  const enums = Object.fromEntries(context.enums.map((entry) => [entry.guid, { name: entry.name, members: entry.members }]));
  return validateSerializedGraph(graph, {
    assetGuid: classId, graphId: "event-graph", classId, enums, parentOf: context.parentOf, otherClassGraphs: context.otherClassGraphs,
    members: classMemberSymbolsFromGraphs({ ...context.otherClassGraphs, [classId]: graph }, { parentOf: context.parentOf }),
  }).filter((entry) => entry.severity === "error").map((entry) => [entry.code, entry.nodeId, entry.pinId, entry.message]);
}

describe("Dialogue Player in Play", () => {
  it("runs a Dialogue from a project Class: Create Object with Dialogue set, bound events, Start Dialogue, Advance, Choose Option and the getters", async () => {
    const { service, document } = await dialogueProject();
    const lantern = await saveDialogue(service);
    const { graph, dialoguePin } = narratorGraph(service, lantern);
    expect(dialoguePin).toBeDefined();
    expect(compilerErrors(service, "Narrator", "Actor", graph)).toEqual([]);
    const scenePath = await saveClass(service, document, "Narrator", "Actor", graph);

    const run = await runProjectScene({ project: service, document, scenePath, ticks: 4, extensions: true });

    expect(run.problems).toEqual([]);
    // Start Dialogue fires State Changed and On Line before it returns; each handler's Advance or Choose Option moves on.
    expect(run.logs).toEqual([
      "state: Line",
      "Guide: Have you seen my lantern?",
      "current text: Have you seen my lantern?",
      "started",
      "state: Choice",
      "choice: Will you help?",
      "options: Of course, show me where it is | Not now",
      "current options: Of course, show me where it is | Not now",
      "event: giveQuest lantern",
      "state: Finished",
      "finished: completed",
    ]);
  }, 120_000);

  it("reports Create Object's empty Dialogue input as a required-input error", async () => {
    const { service } = await dialogueProject();
    const { graph, dialoguePin } = narratorGraph(service, null);
    expect(dialoguePin).toBeDefined();
    expect(compilerErrors(service, "Narrator", "Actor", graph)).toEqual([
      ["pin.missing_input", "create", dialoguePin, '"Dialogue" on Create Object is a required property of the Class it creates and has no asset chosen. Wire or set a value.'],
    ]);
  }, 120_000);

  it("lets a Class with parent Dialogue Player bind its own events, Set Dialogue and Start Dialogue on itself", async () => {
    const { service, document } = await dialogueProject();
    const lantern = await saveDialogue(service);
    await service.saveDocument("extension-graph", "assets/Welcome.hasset", { graph: {
      nodes: [dialogueNode({ id: "start", type: "start" }), dialogueNode({ id: "hello", type: "say", fields: { text: "Welcome to the inn." } }), dialogueNode({ id: "end", type: "end" })],
      edges: [dialogueWire("start", "then", "hello"), dialogueWire("hello", "then", "end")],
    } }, { type: DIALOGUE_TYPE });
    const welcome = service.registry!.getByPath("assets/Welcome.hasset")!.header.guid;

    // Innkeeper's On Init replaces the Dialogue Create Object set, binds On Line and On Dialogue Finished on itself and starts.
    const innkeeper = graphBuilder(service, "Innkeeper", "DialoguePlayer", []);
    {
      const { add, handler, wire } = innkeeper;
      add("init", "Event On Init");
      add("choose", "Set Dialogue", { "default:value": welcome });
      add("bind line", "Bind Event to On Line", {}, "DialoguePlayer");
      add("bind finished", "Bind Event to On Dialogue Finished", {}, "DialoguePlayer");
      add("start", "Start Dialogue", {}, "DialoguePlayer");
      wire("init", "execOut", "choose", "execIn");
      wire("choose", "execOut", "bind line", "execIn");
      wire(handler("Spoke", "On Line", "Spoke"), "OutputDelegate", "bind line", "event");
      wire("bind line", "execOut", "bind finished", "execIn");
      wire(handler("Done", "On Dialogue Finished", "Done"), "OutputDelegate", "bind finished", "event");
      wire("bind finished", "execOut", "start", "exec");
      add("said", "Log", { category: "Dialogue" });
      add("advance", "Advance", {}, "DialoguePlayer");
      wire("Spoke", "execOut", "said", "execIn");
      wire("Spoke", "Text", "said", "message");
      wire("said", "execOut", "advance", "exec");
      add("done", "Log", { category: "Dialogue", "default:message": "innkeeper finished" });
      wire("Done", "execOut", "done", "execIn");
    }
    expect(compilerErrors(service, "Innkeeper", "DialoguePlayer", innkeeper.graph)).toEqual([]);
    await saveClass(service, document, "Innkeeper", "DialoguePlayer", innkeeper.graph);

    // The inherited Dialogue stays a required Create Object input of the subclass.
    const host = graphBuilder(service, "Host", "Actor", [{ id: "kept", kind: "variable", name: "Kept", typeId: "object", typeClassId: "Innkeeper" }]);
    host.add("begin", "Event Begin Play");
    host.add("create", "Create Object");
    const dialoguePin = host.pickClass("create", "Innkeeper");
    expect(dialoguePin).toBeDefined();
    host.wire("begin", "execOut", "create", "execIn");
    expect(compilerErrors(service, "Host", "Actor", host.graph)).toEqual([
      ["pin.missing_input", "create", dialoguePin, '"Dialogue" on Create Object is a required property of the Class it creates and has no asset chosen. Wire or set a value.'],
    ]);
    host.graph.nodes.find((node) => node.id === "create")!.data[`default:${dialoguePin}`] = lantern;
    host.add("keep", "Set Kept");
    host.wire("create", "execOut", "keep", "execIn");
    host.wire("create", "object", "keep", "value");
    expect(compilerErrors(service, "Host", "Actor", host.graph)).toEqual([]);
    const scenePath = await saveClass(service, document, "Host", "Actor", host.graph);

    const run = await runProjectScene({ project: service, document, scenePath, ticks: 4, extensions: true });

    expect(run.problems).toEqual([]);
    expect(run.logs).toEqual(["Welcome to the inn.", "innkeeper finished"]);
  }, 120_000);
});
