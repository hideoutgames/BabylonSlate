import { describe, expect, it } from "vitest";
import { extensionGeneratedGuid, extensionHostModule, loadExtensionGameLibraries, type ExtensionCompiledGraph, type ExtensionGameLibrary, type ExtensionLibraryClass, type ExtensionObjectRuntime } from "./extension-library";

function library(libraryName: string, code: string): ExtensionGameLibrary {
  return {
    extensionGuid: `${libraryName}-guid`, libraryName, label: libraryName, settings: {}, assets: [],
    classes: [], bundle: { entry: "game.js", modules: [{ path: "game.js", code, imports: {} }] },
  };
}

describe("extensionGeneratedGuid", () => {
  const extensionGuid = "a1e00000-0000-4000-8000-000000000003";
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;

  it("gives the same UUID-shaped guid for the same extension, kind and id", () => {
    const guid = extensionGeneratedGuid(extensionGuid, "class", "DialoguePlayer");
    expect(guid).toMatch(UUID);
    expect(extensionGeneratedGuid(extensionGuid, "class", "DialoguePlayer")).toBe(guid);
    // Saved references hold these guids, so the scheme must not drift.
    expect(extensionGeneratedGuid("x", "enum", "y")).toBe("f4678e2d-4cc7-5090-88d8-8517b7cbddc2");
  });

  it("gives different guids when the extension, kind or id differs", () => {
    const guids = [
      extensionGeneratedGuid(extensionGuid, "class", "dialogueState"),
      extensionGeneratedGuid(extensionGuid, "enum", "dialogueState"),
      extensionGeneratedGuid(extensionGuid, "enum", "dialogueStates"),
      extensionGeneratedGuid("a1e00000-0000-4000-8000-000000000004", "enum", "dialogueState"),
    ];
    for (const guid of guids) expect(guid).toMatch(UUID);
    expect(new Set(guids).size).toBe(guids.length);
  });
});

describe("loadExtensionGameLibraries", () => {
  it("lets a library read the libraries before it but not replace, add or change them", () => {
    const errors: Error[] = [];
    const loaded = loadExtensionGameLibraries([
      library("base", "exports.value = () => 'base';"),
      library("intruder", `"use strict";
        const tries = [
          () => { extensions.base = { value: () => 'hijacked' }; },
          () => { extensions.later = { value: () => 'planted' }; },
          () => { delete extensions.base; },
          () => { extensions.base.value = () => 'patched'; },
        ];
        exports.blocked = tries.filter((attempt) => { try { attempt(); return false; } catch { return true; } }).length;
        exports.sees = Object.keys(extensions).join(",");`),
      library("later", "exports.value = () => 'later';"),
    ], (error) => errors.push(error));

    expect(errors).toEqual([]);
    expect(loaded.intruder!.blocked).toBe(4);
    expect(loaded.intruder!.sees).toBe("base");
    expect((loaded.base!.value as () => string)()).toBe("base");
    expect((loaded.later!.value as () => string)()).toBe("later");
  });

  it("freezes each library's exports once it has loaded", () => {
    const loaded = loadExtensionGameLibraries([library("tools", "exports.version = 1;")]);
    expect(Object.isFrozen(loaded.tools)).toBe(true);
    expect(Object.isFrozen(loaded)).toBe(true);
    expect(() => { (loaded.tools as Record<string, unknown>).version = 2; }).toThrow(TypeError);
  });
});

/** As compileExtensionGraph emits it: Greet (state 0) → Finish (state 1); Restart (state 2) has no call and goes to Finish. */
const greeting: ExtensionCompiledGraph = {
  graphType: "dialogue",
  entries: { start: 0, restart: 2 },
  source: [
    "\"use strict\";",
    "globalThis.__graphEvaluations = (globalThis.__graphEvaluations ?? 0) + 1;",
    `const nodes = JSON.parse(${JSON.stringify(JSON.stringify([
      { id: "n1", type: "greet", title: "Greet", call: "greet", pure: false, fields: { text: "Hi" }, exec: ["then"], outputs: [] },
      { id: "n2", type: "finish", title: "Finish", call: "finish", pure: false, fields: {}, exec: [], outputs: [] },
      { id: "n3", type: "restart", title: "Restart", call: null, pure: false, fields: {}, exec: ["then"], outputs: [] },
    ]))});`,
    "async function run(rt, state) {",
    "  for (;;) switch (state) {",
    "    case 0: { const r = await rt.call(0, {}); state = rt.next(0, r, [1]); break; }",
    "    case 1: return await rt.call(1, {});",
    "    case 2: state = 1; break;",
    "    default: return undefined;",
    "  }",
    "}",
    "return { nodes, run };",
  ].join("\n"),
};

describe("haptic:extension graphs", () => {
  const assets: ExtensionGameLibrary["assets"] = [
    { guid: "intro-guid", name: "Intro", type: "dialogue", values: {}, graph: greeting },
    { guid: "speaker-guid", name: "Ada", type: "speaker", values: { name: "Ada" } },
  ];
  const graphs = (exports: Record<string, unknown>) =>
    extensionHostModule({ settings: {}, assets, libraryName: "dialogue" }, () => exports).graphs;
  const counter = globalThis as { __graphEvaluations?: number };

  it("run an asset's graph from its first entry or a named one, evaluating its source once", async () => {
    delete counter.__graphEvaluations;
    const greeted: unknown[] = [];
    const host = graphs({ greet: ({ fields, context }: { fields: unknown; context: unknown }) => { greeted.push([fields, context]); }, finish: () => "done" });

    await expect(host.run("intro-guid", { context: 5 })).resolves.toBe("done");
    await expect(host.run(assets[0]!, { entry: "restart" })).resolves.toBe("done");
    await expect(host.run({ ...assets[0]! })).resolves.toBe("done");
    expect(greeted).toEqual([[{ text: "Hi" }, 5], [{ text: "Hi" }, undefined]]);
    expect(counter.__graphEvaluations).toBe(1);
    delete counter.__graphEvaluations;
  });

  it("say whether an asset has a graph, or a given entry", () => {
    const host = graphs({});
    expect([host.has("intro-guid"), host.has(assets[0]!, "restart"), host.has("intro-guid", "end"), host.has("speaker-guid"), host.has("missing")])
      .toEqual([true, true, false, false, false]);
  });

  it("reject naming the library, asset and node when something is missing", async () => {
    const host = graphs({ greet: () => undefined });
    await expect(host.run("intro-guid")).rejects.toThrow("Extension library dialogue has no function finish (node Finish in Intro).");
    await expect(graphs({ greet: "not a function" }).run("intro-guid")).rejects.toThrow("Extension library dialogue has no function greet (node Greet in Intro).");
    await expect(host.run("speaker-guid")).rejects.toThrow("Extension library dialogue: asset Ada is not a graph.");
    await expect(host.run("missing")).rejects.toThrow("Extension library dialogue has no asset missing.");
    await expect(host.run(undefined as unknown as string)).rejects.toThrow("Extension library dialogue: graphs.run needs one of the library's assets or its guid.");
    await expect(host.run("intro-guid", { entry: "end" })).rejects.toThrow("Extension library dialogue: graph Intro has no entry node end.");
  });

  it("reach the library's own exports once it has loaded", async () => {
    const loaded = loadExtensionGameLibraries([{
      ...library("dialogue", [
        "const { graphs } = require('haptic:extension');",
        "exports.greet = () => undefined;",
        "exports.finish = ({ node, asset, execOutputs }) => `${node.type}:${asset.name}:${execOutputs.length}`;",
        "exports.play = (guid) => graphs.run(guid);",
      ].join("\n")),
      assets,
    }].map((entry) => ({ ...entry, bundle: { ...entry.bundle, modules: [{ ...entry.bundle.modules[0]!, imports: { "haptic:extension": "haptic:extension" } }] } })));

    await expect((loaded.dialogue!.play as (guid: string) => Promise<unknown>)("intro-guid")).resolves.toBe("finish:Intro:0");
  });
});

describe("haptic:extension graph cancellation", () => {
  /** Wait (state 0, a latent node) → Finish (state 1). */
  const waiting: ExtensionCompiledGraph = {
    graphType: "dialogue",
    entries: { start: 0 },
    source: [
      "\"use strict\";",
      `const nodes = JSON.parse(${JSON.stringify(JSON.stringify([
        { id: "n1", type: "wait", title: "Wait", call: "wait", pure: false, fields: {}, exec: ["then"], outputs: [] },
        { id: "n2", type: "finish", title: "Finish", call: "finish", pure: false, fields: {}, exec: [], outputs: [] },
      ]))});`,
      "async function run(rt, state) {",
      "  for (;;) switch (state) {",
      "    case 0: { const r = await rt.call(0, {}); state = rt.next(0, r, [1]); break; }",
      "    case 1: return await rt.call(1, {});",
      "    default: return undefined;",
      "  }",
      "}",
      "return { nodes, run };",
    ].join("\n"),
  };
  const assets: ExtensionGameLibrary["assets"] = [{ guid: "talk-guid", name: "Talk", type: "dialogue", values: {}, graph: waiting }];
  const host = (exports: Record<string, unknown>) => extensionHostModule({ settings: {}, assets }, () => exports).graphs;

  it("calls no node and resolves undefined when the signal is aborted before the run starts", async () => {
    const called: string[] = [];
    const graphs = host({ wait: () => { called.push("wait"); }, finish: () => { called.push("finish"); return "done"; } });
    await expect(graphs.run("talk-guid", { signal: { aborted: true } })).resolves.toBeUndefined();
    expect(called).toEqual([]);
  });

  it("calls no further node once the signal is aborted while a node waits, and resolves undefined", async () => {
    const called: string[] = [];
    let resume: () => void = () => undefined;
    const signal = { aborted: false };
    const graphs = host({
      wait: () => { called.push("wait"); return new Promise<void>((resolve) => { resume = resolve; }); },
      finish: () => { called.push("finish"); return "done"; },
    });
    const running = graphs.run("talk-guid", { signal });
    await Promise.resolve();
    expect(called).toEqual(["wait"]);
    signal.aborted = true;
    resume();
    await expect(running).resolves.toBeUndefined();
    expect(called).toEqual(["wait"]);
  });

  it("runs to the end, and rejects on a node's error, while the signal is not aborted", async () => {
    await expect(host({ wait: () => undefined, finish: () => "done" }).run("talk-guid", { signal: { aborted: false } })).resolves.toBe("done");
    await expect(host({ wait: () => { throw new Error("broken"); }, finish: () => "done" }).run("talk-guid", { signal: { aborted: false } }))
      .rejects.toThrow("broken");
  });
});

describe("haptic:extension objects", () => {
  /** Dialogue Player as the editor links it: the runtime names come from the display names. */
  const player: ExtensionLibraryClass = {
    id: "DialoguePlayer",
    displayName: "Dialogue Player",
    properties: [{ id: "dialogue", variable: "Dialogue", displayName: "Dialogue", required: true }],
    events: [{ id: "onLine", dispatcher: "On_Line", pins: ["speaker", "text"] }, { id: "onStarted", dispatcher: "On_Started", pins: [] }],
  };
  type FakeObject = { classId: string; variables: Map<string, unknown> };
  /** A stand-in world: objects are `{ classId, variables }`; MyPlayer is a Dialogue Player. */
  function world() {
    const parents: Record<string, string> = { MyPlayer: "DialoguePlayer", DialoguePlayer: "Object", Crate: "Object" };
    const fired: Array<[unknown, string, readonly unknown[]]> = [];
    const runtime: ExtensionObjectRuntime = {
      isA: (object, classId) => {
        let current: string | undefined = (object as FakeObject | null)?.classId;
        while (current) {
          if (current === classId) return true;
          current = parents[current];
        }
        return false;
      },
      getVariable: (object, name) => (object as FakeObject).variables.get(name),
      setVariable: (object, name, value) => { (object as FakeObject).variables.set(name, value); },
      fireDispatcher: (object, dispatcher, values) => { fired.push([object, dispatcher, values]); },
    };
    const make = (classId: string, variables: Record<string, unknown> = {}): FakeObject => ({ classId, variables: new Map(Object.entries(variables)) });
    return { runtime, fired, make };
  }
  const objectsOf = (runtime?: ExtensionObjectRuntime) =>
    extensionHostModule({ settings: {}, assets: [], libraryName: "dialogue", classes: [player] }, () => ({}), runtime).objects;

  it("fire a declared event on its class or a subclass, mapping named values to the dispatcher's pins in order", () => {
    const { runtime, fired, make } = world();
    const objects = objectsOf(runtime);
    const instance = make("MyPlayer");
    objects.fire(instance, "onLine", { text: "Hello", speaker: "Ada", extra: 1 });
    objects.fire(instance, "onLine", { text: "Bye" });
    objects.fire(instance, "onStarted");
    expect(fired).toEqual([[instance, "On_Line", ["Ada", "Hello"]], [instance, "On_Line", [undefined, "Bye"]], [instance, "On_Started", []]]);
  });

  it("get and set a property by manifest id through its runtime variable", () => {
    const { runtime, make } = world();
    const objects = objectsOf(runtime);
    const instance = make("DialoguePlayer", { Dialogue: "intro-guid" });
    expect(objects.get(instance, "dialogue")).toBe("intro-guid");
    objects.set(instance, "dialogue", "outro-guid");
    expect(instance.variables.get("Dialogue")).toBe("outro-guid");
    expect(objects.require(instance, "dialogue")).toBe("outro-guid");
  });

  it.each([null, undefined, ""])("require throws naming the class and property when the value is %j", (value) => {
    const { runtime, make } = world();
    const instance = make("MyPlayer", value === undefined ? {} : { Dialogue: value });
    expect(() => objectsOf(runtime).require(instance, "dialogue"))
      .toThrow("Dialogue Player: Dialogue is not set. Set it on the Create Object node, or with Set Dialogue, before this call.");
  });

  it("throw actionable errors for another object, an unknown member and outside a running game", () => {
    const { runtime, fired, make } = world();
    const objects = objectsOf(runtime);
    const instance = make("DialoguePlayer");
    expect(() => objects.fire(make("Crate"), "onLine")).toThrow("Extension library dialogue: that value is not an object of a class this extension declares.");
    expect(() => objects.get(null, "dialogue")).toThrow("Extension library dialogue: that value is not an object of a class this extension declares.");
    expect(() => objects.fire(instance, "onEnd")).toThrow("Extension library dialogue: class Dialogue Player declares no event onEnd.");
    expect(() => objects.set(instance, "speed", 1)).toThrow("Extension library dialogue: class Dialogue Player declares no property speed.");
    expect(fired).toEqual([]);
    const outside = objectsOf();
    for (const attempt of [
      () => outside.fire(instance, "onLine"), () => outside.get(instance, "dialogue"),
      () => outside.set(instance, "dialogue", "x"), () => outside.require(instance, "dialogue"),
    ]) expect(attempt).toThrow("Extension library dialogue: objects is available only while a game runs.");
  });
});
