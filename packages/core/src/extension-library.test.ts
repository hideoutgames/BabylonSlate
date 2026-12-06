import { describe, expect, it } from "vitest";
import { extensionGeneratedGuid, extensionHostModule, loadExtensionGameLibraries, type ExtensionCompiledGraph, type ExtensionGameLibrary } from "./extension-library";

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
