import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  compileExtensionGraph, decodeAssetDocument, decodeExtensionSettings, normalizeExtensionGraphDocument, readExtensionCodeFiles,
  type ExtensionDescriptor,
} from "@haptic/assets";
import {
  EXTENSION_HOST_MODULE, evaluateExtensionBundle, extensionHostModule, jsIdent, platformSymbols, type ExtensionLibraryAsset,
  type ExtensionObjectRuntime, type SerializedGraph,
} from "@haptic/core";
import { EditorExtensionHost, type EditorExtensionServices } from "./editor-extension-host";
import { ensureEngineExtensionStorage } from "./engine-extensions";
import { extensionAssetTypes, resolveExtensionAssetPayload } from "./extension-asset-types";
import { extensionLibraryClasses, generateExtensionAssets } from "./extension-generated-assets";
import { linkExtensionModules } from "./extension-modules";

const GUID = "a1e00000-0000-4000-8000-000000000003";
const SPEAKER_TYPE = `extension.${GUID}.speaker`;
const DIALOGUE_TYPE = `extension.${GUID}.dialogue.graph`;

/** The bundled Dialogue package as the Engine library serves it: manifest, descriptor and every code file. */
async function bundledDialogue() {
  const storage = await ensureEngineExtensionStorage();
  const settings = decodeExtensionSettings(await storage.readBinary("dialogue/extension.json"));
  const files = await readExtensionCodeFiles(storage, "dialogue");
  const descriptor: ExtensionDescriptor = {
    extensionGuid: settings.extensionGuid, folderName: "dialogue", folderPath: "dialogue", settingsPath: "dialogue/extension.json",
    contentPath: "dialogue/assets", source: "engine", readOnly: true, settings,
  };
  return { settings, files, descriptor };
}

/** The Dialogue Player Class the editor generates from the manifest, as Play compiles it. */
async function generatedDialoguePlayer(descriptor: ExtensionDescriptor): Promise<SerializedGraph> {
  const file = (await generateExtensionAssets(descriptor, () => 1)).find((entry) => entry.path.endsWith("/DialoguePlayer.class.hasset"))!;
  return (await decodeAssetDocument(file.bytes)).payload as unknown as SerializedGraph;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Bundled Dialogue extension", () => {
  it("is an Experimental gameplay extension declaring its assets, graph, enum and Dialogue Player class, with nodes headed by engine roles", async () => {
    const { settings, files } = await bundledDialogue();
    expect(settings).toMatchObject({
      displayName: "Dialogue", experimental: true, enabledByDefault: false, editorOnly: false, libraryName: "dialogue",
    });
    expect(files.map((file) => file.path)).toEqual(["code/editors.tsx", "game.ts", "index.ts"]);
    const { contributes } = settings;
    expect(contributes.assetTypes?.map((type) => [type.id, type.graph ?? null, type.editorOnly]))
      .toEqual([["speaker", null, false], ["dialogue", "dialogue", false]]);
    // Every header takes an engine role (Say's is derived as latent): no colour of its own.
    expect(contributes.graphTypes?.[0]?.nodes.map((node) => [node.id, node.role ?? null, node.color ?? null, node.body ?? null])).toEqual([
      ["start", "event", null, null],
      ["say", null, null, "say"],
      ["choice", "flow", null, "choice"],
      ["setFlag", "variable", null, "flag"],
      ["branchOnFlag", "flow", null, "flag"],
      ["triggerEvent", "function", null, "event"],
      ["end", "event", null, null],
    ]);
    // Class graphs reach Dialogue through the Dialogue Player class; the old global node and sample command are gone.
    expect(contributes.nodes ?? []).toEqual([]);
    expect(contributes.menus ?? []).toEqual([]);
    expect(contributes.enums?.map((entry) => [entry.id, entry.members.map((member) => member.name)]))
      .toEqual([["dialogueState", ["Idle", "Line", "Choice", "Event", "Finished"]]]);
    const player = contributes.classes?.[0];
    expect(player?.id).toBe("DialoguePlayer");
    expect(player?.properties.map((property) => [property.id, property.required])).toEqual([["dialogue", true]]);
    expect(player?.events.map((event) => event.id))
      .toEqual(["onDialogueStarted", "onLine", "onChoice", "onEvent", "onDialogueFinished", "onStateChanged"]);
  });

  // The page's text is the contract: a reader looks for the name the page gives.
  it("names its asset types, nodes, events, functions and states as its page does", async () => {
    const { contributes } = (await bundledDialogue()).settings;
    const page = readFileSync(new URL("../../../../docs/projects/dialogue.md", import.meta.url), "utf8");
    const player = contributes.classes![0]!;
    const names = [
      ...contributes.assetTypes!.map((type) => type.title), ...contributes.graphTypes![0]!.nodes.map((node) => node.displayName),
      ...player.events!.map((event) => event.displayName), ...player.functions!.map((entry) => entry.displayName), ...contributes.enums![0]!.members.map((member) => member.name),
    ];
    expect(names.length).toBeGreaterThan(25);
    expect(names.filter((name) => !page.includes(`**${name}**`))).toEqual([]);
  });

  it("registers the Choices editor and the Say, Choice, Flag and Event bodies from its .tsx file, and no command", async () => {
    const { files, descriptor } = await bundledDialogue();
    const services = { assets: { list: async () => [], read: async () => ({ payload: {} }) } } as unknown as EditorExtensionServices;
    const host = new EditorExtensionHost(services);
    expect(await host.activate({ id: GUID, entry: descriptor.settings.entryPoint, files })).toBe(true);
    expect(host.getDiagnostics()).toEqual([]);
    expect(typeof host.propertyEditor(GUID, "choices")).toBe("function");
    for (const body of ["say", "choice", "flag", "event"]) expect(typeof host.nodeBody(GUID, body)).toBe("function");
    expect(host.listCommands()).toEqual([]);
    await host.dispose();
  }, 30_000);
});

// ---------------------------------------------------------------------------------------------------------------
// The game library, run against the real compiler, graph driver and `objects`, with the classes the editor links
// (`extensionLibraryClasses`). The script host's runtime is a stand-in that holds each player's variables and records
// every dispatcher fired, accepting only the keys the generated Dialogue Player Class declares.

type Fields = Record<string, unknown>;
const node = (id: string, type: string, fields: Fields = {}) => ({ id, type, position: { x: 0, y: 0 }, fields, inputs: {} });
const wire = (from: string, pin: string, to: string) =>
  ({ id: `${from}-${pin}-${to}`, sourceNodeId: from, sourcePinId: pin, targetNodeId: to, targetPinId: "execIn" });

/** Start, a line, a choice; Yes sets a flag and thanks the player, No ends at once. */
const MAIN = {
  nodes: [
    node("start", "start"),
    node("greet", "say", { speaker: "speaker-guide", text: "Hello! Could you help me find my lantern?" }),
    node("ask", "choice", { prompt: "Will you help?", choices: [{ id: "yes", text: "Of course" }, { id: "no", text: "Not now" }] }),
    node("remember", "setFlag", { flag: "helped", value: true }),
    node("thanks", "say", { speaker: "speaker-guide", text: "Thank you!" }),
    node("end", "end"),
  ],
  edges: [
    wire("start", "then", "greet"), wire("greet", "then", "ask"), wire("ask", "choices.yes", "remember"),
    wire("ask", "choices.no", "end"), wire("remember", "then", "thanks"), wire("thanks", "then", "end"),
  ],
};
/** Two Trigger Events, the second waiting for Advance, then a line. */
const EVENTS = {
  nodes: [
    node("start", "start"),
    node("door", "triggerEvent", { eventName: "openDoor", payload: "north" }),
    node("cutscene", "triggerEvent", { eventName: "cutscene", wait: true }),
    node("after", "say", { text: "That was loud." }),
    node("end", "end"),
  ],
  edges: [wire("start", "then", "door"), wire("door", "then", "cutscene"), wire("cutscene", "then", "after"), wire("after", "then", "end")],
};
/** Greets by the flag MAIN sets. */
const RETURNING = {
  nodes: [
    node("start", "start"),
    node("check", "branchOnFlag", { flag: "helped" }),
    node("back", "say", { text: "Welcome back." }),
    node("new", "say", { text: "Hello, stranger." }),
    node("end", "end"),
  ],
  edges: [
    wire("start", "then", "check"), wire("check", "true", "back"), wire("check", "false", "new"),
    wire("back", "then", "end"), wire("new", "then", "end"),
  ],
};

interface Fired { player: string; event: string; values: Fields }

/** A Dialogue Player instance as game code sees it: an opaque object. `name` labels it in the recorded events. */
interface Instance { name: string }

interface DialogueLibrary {
  startDialogue(self: Instance): boolean;
  stopDialogue(self: Instance): void;
  advance(self: Instance): boolean;
  chooseOption(self: Instance, index: number): boolean;
  setFlagOn(self: Instance, flag: string, value: boolean): void;
  getFlag(self: Instance, flag: string): boolean;
  getCurrentText(self: Instance): string;
  getCurrentSpeaker(self: Instance): { name: string; color: { x: number; y: number; z: number; w: number } };
  getCurrentOptions(self: Instance): string[];
  getDialogueState(self: Instance): string;
  isRunning(self: Instance): boolean;
}

const UNSET = "Dialogue Player: Dialogue is not set. Set it on the Create Object node, or with Set Dialogue, before this call.";

/** Compiles the three Dialogues and a Speaker, links game.ts, and loads it with a recording `objects`. */
async function loadLibrary() {
  const { settings, files, descriptor } = await bundledDialogue();
  const types = extensionAssetTypes([descriptor]);
  const dialogueType = types.find((type) => type.type === DIALOGUE_TYPE)!;
  const speakerType = types.find((type) => type.type === SPEAKER_TYPE)!;
  const compile = (guid: string, name: string, raw: unknown): ExtensionLibraryAsset => {
    const graph = normalizeExtensionGraphDocument(raw, dialogueType.graph!);
    const compiled = compileExtensionGraph(graph, dialogueType.graph!, { guid, name });
    expect(compiled.diagnostics).toEqual([]);
    return { guid, name, type: "dialogue", values: {}, graph: compiled.graph! };
  };
  const assets: ExtensionLibraryAsset[] = [
    {
      guid: "speaker-guide", name: "Guide", type: "speaker",
      values: resolveExtensionAssetPayload(speakerType, { name: "Guide", color: [0.25, 0.5, 1, 1] }) as ExtensionLibraryAsset["values"],
    },
    compile("dialogue-main", "Main", MAIN),
    compile("dialogue-events", "Events", EVENTS),
    compile("dialogue-returning", "Returning", RETURNING),
  ];

  // The script host's side, as it lends it: instances of Dialogue Player, their variables by name, and their dispatchers
  // by key. Only keys the generated Dialogue Player Class declares are accepted, so the manifest, the generated
  // Class and what `objects` derives from it (`extensionLibraryClasses`) must agree.
  const generatedClass = await generatedDialoguePlayer(descriptor);
  const variables = new Set(generatedClass.members!.filter((member) => member.kind === "variable").map((member) => member.name));
  const dispatchers = new Map(generatedClass.members!.filter((member) => member.kind === "dispatcher").map((member) => [jsIdent(member.name), member]));
  const events = settings.contributes.classes!.find((entry) => entry.id === "DialoguePlayer")!.events;
  const players = new WeakMap<object, Map<string, unknown>>();
  const fired: Fired[] = [];
  const runtime: ExtensionObjectRuntime = {
    isA: (object, classId) => classId === "DialoguePlayer" && typeof object === "object" && object !== null && players.has(object),
    getVariable(object, name) {
      if (!variables.has(name)) throw new Error(`Dialogue Player has no variable ${name}.`);
      return players.get(object as object)!.get(name);
    },
    setVariable(object, name, value) {
      if (!variables.has(name)) throw new Error(`Dialogue Player has no variable ${name}.`);
      players.get(object as object)!.set(name, value);
    },
    fireDispatcher(object, dispatcher, values) {
      const member = dispatchers.get(dispatcher);
      if (!member) throw new Error(`Dialogue Player has no dispatcher ${dispatcher}.`);
      // Bound custom events take the dispatcher's pins in order.
      expect(values).toHaveLength(member.pins!.length);
      const event = events.find((entry) => jsIdent(entry.displayName) === dispatcher)!;
      fired.push({
        player: (object as Instance).name, event: event.id,
        values: structuredClone(Object.fromEntries(event.pins.map((pin, index) => [pin.id, values[index]]))),
      });
    },
  };

  const bundle = await linkExtensionModules(files, settings.gameEntryPoint, platformSymbols("web", { editor: false }), "game");
  let exports: Readonly<Record<string, unknown>> = {};
  const module = extensionHostModule(
    { settings: {}, assets, libraryName: "dialogue", classes: extensionLibraryClasses(descriptor) }, () => exports, runtime);
  exports = evaluateExtensionBundle(bundle, "Dialogue", { extensions: {} }, { [EXTENSION_HOST_MODULE]: module });
  const library = exports as unknown as DialogueLibrary;

  /** A new Dialogue Player; `dialogue` is set as Create Object sets it, by the variable's name. */
  const player = (name: string, dialogue: string | null = "dialogue-main"): Instance => {
    const instance = { name };
    players.set(instance, new Map());
    if (dialogue !== null) module.objects.set(instance, "dialogue", dialogue);
    return instance;
  };
  /** The events fired since the last call. */
  const take = () => fired.splice(0);
  return { library, player, take, setDialogue: (instance: Instance, guid: string) => module.objects.set(instance, "dialogue", guid) };
}

/** Lets resumed nodes and finished runs continue: microtasks and a macrotask. */
const settle = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

const ev = (player: string, event: string, values: Fields = {}): Fired => ({ player, event, values });

describe("Dialogue Player", () => {
  it("fires Started, State Changed and Line in order, waits at the line, then offers the choice and finishes", async () => {
    const { library, player, take } = await loadLibrary();
    const ada = player("Ada");
    expect(library.getDialogueState(ada)).toBe("Idle");
    expect(library.startDialogue(ada)).toBe(true);
    await settle();
    expect(take()).toEqual([
      ev("Ada", "onDialogueStarted"),
      ev("Ada", "onStateChanged", { state: "Line" }),
      ev("Ada", "onLine", { speaker: "Guide", text: "Hello! Could you help me find my lantern?" }),
    ]);
    expect(library.isRunning(ada)).toBe(true);
    expect(library.getCurrentText(ada)).toBe("Hello! Could you help me find my lantern?");
    expect(library.getCurrentSpeaker(ada)).toEqual({ name: "Guide", color: { x: 0.25, y: 0.5, z: 1, w: 1 } });

    expect(library.advance(ada)).toBe(true);
    await settle();
    expect(take()).toEqual([
      ev("Ada", "onStateChanged", { state: "Choice" }),
      ev("Ada", "onChoice", { prompt: "Will you help?", options: ["Of course", "Not now"] }),
    ]);
    expect(library.getCurrentOptions(ada)).toEqual(["Of course", "Not now"]);
    expect(library.getCurrentSpeaker(ada).name).toBe("");

    expect(library.chooseOption(ada, 0)).toBe(true);
    await settle();
    expect(take()).toEqual([
      ev("Ada", "onStateChanged", { state: "Line" }),
      ev("Ada", "onLine", { speaker: "Guide", text: "Thank you!" }),
    ]);
    expect(library.getFlag(ada, "helped")).toBe(true);
    expect(library.advance(ada)).toBe(true);
    await settle();
    expect(take()).toEqual([
      ev("Ada", "onStateChanged", { state: "Finished" }),
      ev("Ada", "onDialogueFinished", { completed: true }),
    ]);
    expect(library.isRunning(ada)).toBe(false);
    expect(library.getDialogueState(ada)).toBe("Finished");
    expect(library.getCurrentText(ada)).toBe("");
    expect(library.getCurrentOptions(ada)).toEqual([]);
  }, 30_000);

  it("keeps two players running at once independent", async () => {
    const { library, player, take } = await loadLibrary();
    const ada = player("Ada");
    const ben = player("Ben");
    library.startDialogue(ada);
    library.startDialogue(ben);
    await settle();
    take();
    expect(library.advance(ada)).toBe(true);
    await settle();
    expect(take().map((fired) => [fired.player, fired.event])).toEqual([["Ada", "onStateChanged"], ["Ada", "onChoice"]]);
    // Ben still waits at his line; Ada's choice is not his.
    expect(library.getDialogueState(ben)).toBe("Line");
    expect(library.getCurrentText(ben)).toBe("Hello! Could you help me find my lantern?");
    expect(library.chooseOption(ben, 0)).toBe(false);
    expect(library.chooseOption(ada, 1)).toBe(true);
    await settle();
    expect(take()).toEqual([ev("Ada", "onStateChanged", { state: "Finished" }), ev("Ada", "onDialogueFinished", { completed: true })]);
    expect(library.getFlag(ada, "helped")).toBe(false);
    expect(library.isRunning(ben)).toBe(true);
    expect(library.getDialogueState(ben)).toBe("Line");
  }, 30_000);

  it("stops mid-line: Idle and Finished with Completed false, and the stopped run never reaches its next node", async () => {
    const { library, player, take } = await loadLibrary();
    const ada = player("Ada");
    library.startDialogue(ada);
    await settle();
    take();
    library.stopDialogue(ada);
    expect(take()).toEqual([ev("Ada", "onStateChanged", { state: "Idle" }), ev("Ada", "onDialogueFinished", { completed: false })]);
    await settle();
    // Releasing the parked line must not let the run go on to the Choice.
    expect(take()).toEqual([]);
    expect(library.getDialogueState(ada)).toBe("Idle");
    expect(library.isRunning(ada)).toBe(false);
    expect(library.advance(ada)).toBe(false);
  }, 30_000);

  it("restarts a running player: the old run ends with Completed false and only the new one continues", async () => {
    const { library, player, take } = await loadLibrary();
    const ada = player("Ada");
    library.startDialogue(ada);
    await settle();
    take();
    expect(library.startDialogue(ada)).toBe(true);
    await settle();
    expect(take()).toEqual([
      ev("Ada", "onStateChanged", { state: "Idle" }),
      ev("Ada", "onDialogueFinished", { completed: false }),
      ev("Ada", "onDialogueStarted"),
      ev("Ada", "onStateChanged", { state: "Line" }),
      ev("Ada", "onLine", { speaker: "Guide", text: "Hello! Could you help me find my lantern?" }),
    ]);
    expect(library.advance(ada)).toBe(true);
    await settle();
    // One choice, from the new run; the old one did not wake up and present its own.
    expect(take().filter((fired) => fired.event === "onChoice")).toHaveLength(1);
    expect(library.chooseOption(ada, 1)).toBe(true);
    await settle();
    expect(take()).toEqual([ev("Ada", "onStateChanged", { state: "Finished" }), ev("Ada", "onDialogueFinished", { completed: true })]);
  }, 30_000);

  it("Trigger Event fires On Event and continues at once, or with Wait on, waits in the Event state for Advance", async () => {
    const { library, player, take } = await loadLibrary();
    const ada = player("Ada", "dialogue-events");
    library.startDialogue(ada);
    await settle();
    expect(take()).toEqual([
      ev("Ada", "onDialogueStarted"),
      ev("Ada", "onEvent", { eventName: "openDoor", payload: "north" }),
      ev("Ada", "onStateChanged", { state: "Event" }),
      ev("Ada", "onEvent", { eventName: "cutscene", payload: "" }),
    ]);
    expect(library.getDialogueState(ada)).toBe("Event");
    expect(library.chooseOption(ada, 0)).toBe(false);
    expect(library.advance(ada)).toBe(true);
    await settle();
    expect(take()).toEqual([ev("Ada", "onStateChanged", { state: "Line" }), ev("Ada", "onLine", { speaker: "", text: "That was loud." })]);
  }, 30_000);

  it("keeps flags with the player across Starts, and Set Flag from a Class graph reaches Branch on Flag", async () => {
    const { library, player, take, setDialogue } = await loadLibrary();
    const ada = player("Ada");
    library.startDialogue(ada);
    await settle();
    library.advance(ada);
    await settle();
    library.chooseOption(ada, 0);
    await settle();
    library.advance(ada);
    await settle();
    take();
    setDialogue(ada, "dialogue-returning");
    library.startDialogue(ada);
    await settle();
    expect(take().at(-1)).toEqual(ev("Ada", "onLine", { speaker: "", text: "Welcome back." }));

    const ben = player("Ben", "dialogue-returning");
    library.startDialogue(ben);
    await settle();
    expect(library.getCurrentText(ben)).toBe("Hello, stranger.");
    library.setFlagOn(ben, "helped", true);
    library.startDialogue(ben);
    await settle();
    expect(library.getCurrentText(ben)).toBe("Welcome back.");
    expect(library.getFlag(ben, "helped")).toBe(true);
    expect(library.getFlag(ben, "other")).toBe(false);
  }, 30_000);

  it("refuses to start without a Dialogue, or with an asset that is not one, firing nothing", async () => {
    const { library, player, take } = await loadLibrary();
    const unset = player("Ada", null);
    expect(() => library.startDialogue(unset)).toThrow(UNSET);
    const speaker = player("Ben", "speaker-guide");
    expect(() => library.startDialogue(speaker)).toThrow("Dialogue Player: Dialogue does not name a Dialogue asset.");
    expect(take()).toEqual([]);
    expect(library.isRunning(unset)).toBe(false);
    expect(library.getDialogueState(speaker)).toBe("Idle");
  }, 30_000);

  it("returns false from Advance and Choose Option in the wrong state or with an option out of range", async () => {
    const { library, player, take } = await loadLibrary();
    const ada = player("Ada");
    // Never started.
    expect(library.advance(ada)).toBe(false);
    expect(library.chooseOption(ada, 0)).toBe(false);
    library.startDialogue(ada);
    await settle();
    // At a line.
    expect(library.chooseOption(ada, 0)).toBe(false);
    library.advance(ada);
    await settle();
    take();
    // At the choice: Advance cannot pick for the player, and only its two options exist.
    expect(library.advance(ada)).toBe(false);
    expect(library.chooseOption(ada, 2)).toBe(false);
    expect(library.chooseOption(ada, -1)).toBe(false);
    await settle();
    expect(take()).toEqual([]);
    expect(library.getDialogueState(ada)).toBe("Choice");
    expect(library.chooseOption(ada, 1)).toBe(true);
  }, 30_000);
});
