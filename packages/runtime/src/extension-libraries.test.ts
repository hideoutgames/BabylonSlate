import { describe, expect, it, vi } from "vitest";
import { createActor, jsIdent, type ExtensionGameLibrary } from "@haptic/core";
import { EngineObject } from "@haptic/object-model";
import type { LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { runtimeOptionsFromLoadControl } from "./play-load";
import { ScriptHost } from "./script-host";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

function library(libraryName: string, modules: Record<string, string>, entry = Object.keys(modules)[0]!, imports: Record<string, Record<string, string>> = {}, settings: ExtensionGameLibrary["settings"] = {}, assets: ExtensionGameLibrary["assets"] = []): ExtensionGameLibrary {
  return {
    extensionGuid: `${libraryName}-guid`,
    libraryName,
    label: libraryName[0]!.toUpperCase() + libraryName.slice(1),
    settings,
    assets,
    classes: [],
    bundle: { entry, modules: Object.entries(modules).map(([path, code]) => ({ path, code, imports: imports[path] ?? {} })) },
  };
}

/** Begin Play → Execute Script (`value` 3 in, `result` out) → Log `result` in category Probe. */
function bodyGraph(body: string): LogicGraph {
  return {
    id: "event-graph",
    kind: "event",
    nodes: [
      graphNode(registry, "begin", "flow.event.beginPlay"),
      graphNode(registry, "js", "debug.executeScript", {
        inputs: [{ name: "value", type: { kind: "float" } }],
        outputs: [{ name: "result", type: { kind: "string" } }],
        body,
        "default:in_value": 3,
      }),
      graphNode(registry, "log", "debug.log", { category: "Probe" }),
    ],
    edges: [
      wire("begin", "execOut", "js", "execIn"),
      wire("js", "execOut", "log", "execIn"),
      wire("js", "out_result", "log", "message"),
    ],
  };
}

async function run(body: string, extensionLibraries: ExtensionGameLibrary[]) {
  const scenario = await startGraphScenario({
    scripts: [compileClassScript({ registry, classId: "Hero", graph: bodyGraph(body) })],
    actors: [createActor("hero", "Hero", { classId: "Hero" })],
    runtime: { extensionLibraries },
  });
  scenario.stop();
  return scenario;
}

describe("Extension game libraries", () => {
  it("are reachable from Execute Script, and each sees the libraries loaded before it", async () => {
    const base = library("base", { "game.js": "exports.double = (value) => value * 2;" });
    const tools = library("tools", {
      "game.js": "const { triple } = require('./code/math');\nexports.describe = (value) => `${extensions.base.double(triple(value))}`;",
      "code/math.js": "exports.triple = (value) => value * 3;",
    }, "game.js", { "game.js": { "./code/math": "code/math.js" } });

    const scenario = await run("result = extensions.tools.describe(value);", [base, tools]);

    expect(scenario.diagnostics()).toEqual([]);
    expect(scenario.logs("Probe")).toEqual(["18"]);
  });

  it("give each library its own Project Settings values through haptic:extension", async () => {
    const weather = library("weather", {
      "game.js": "const { settings } = require('haptic:extension');\nexports.describe = (value) => `${settings.region}:${settings.scale * value}`;",
    }, "game.js", { "game.js": { "haptic:extension": "haptic:extension" } }, { region: "north", scale: 2 });

    const scenario = await run("result = extensions.weather.describe(value);", [weather]);

    expect(scenario.diagnostics()).toEqual([]);
    expect(scenario.logs("Probe")).toEqual(["north:6"]);
  });

  it("give each library its own gameplay assets through haptic:extension, frozen", async () => {
    const weather = library("weather", {
      "game.js": [
        "const { assets } = require('haptic:extension');",
        "exports.describe = (value) => {",
        "  const presets = assets.list('preset');",
        "  let mutated = 'no';",
        "  try { presets[0].values.rain = 99; mutated = String(presets[0].values.rain === 99); } catch { mutated = 'threw'; }",
        "  return [presets.map((asset) => `${asset.name}=${asset.values.rain * value}`).join(','), assets.list().length,",
        "    assets.get('zone-guid')?.name, String(assets.get('missing')), mutated].join('|');",
        "};",
      ].join('\n'),
    }, "game.js", { "game.js": { "haptic:extension": "haptic:extension" } }, {}, [
      { guid: "dry-guid", name: "Dry", type: "preset", values: { rain: 0 } },
      { guid: "wet-guid", name: "Wet", type: "preset", values: { rain: 2 } },
      { guid: "zone-guid", name: "Coast", type: "zone", values: { radius: 5 } },
    ]);

    const scenario = await run("result = extensions.weather.describe(value);", [weather]);

    expect(scenario.diagnostics()).toEqual([]);
    // Library code runs in strict mode only when it opts in, so a frozen write is ignored rather than thrown.
    expect(scenario.logs("Probe")).toEqual(["Dry=0,Wet=6|3|Coast|null|false"]);
  });

  it("run a library's graph assets, whose nodes call the library's own functions", async () => {
    // A compiled graph as the editor ships it: Greet (state 0) → Finish (state 1), both in this library.
    const graph = {
      graphType: "dialogue",
      entries: { start: 0 },
      source: [
        "\"use strict\";",
        `const nodes = JSON.parse(${JSON.stringify(JSON.stringify([
          { id: "n1", type: "greet", title: "Greet", call: "greet", pure: false, fields: { text: "Hi" }, exec: ["then"], outputs: ["name"] },
          { id: "n2", type: "finish", title: "Finish", call: "finish", pure: false, fields: {}, exec: [], outputs: [] },
        ]))});`,
        "async function run(rt, state) {",
        "  let v0_0;",
        "  for (;;) switch (state) {",
        "    case 0: { const r = await rt.call(0, {}); v0_0 = rt.out(0, r, \"name\"); state = rt.next(0, r, [1]); break; }",
        "    case 1: return await rt.call(1, { [\"name\"]: v0_0 });",
        "    default: return undefined;",
        "  }",
        "}",
        "return { nodes, run };",
      ].join("\n"),
    };
    const dialogue = library("dialogue", {
      "game.js": [
        "const { graphs, assets } = require('haptic:extension');",
        "exports.greet = ({ fields, context }) => ({ outputs: { name: `${fields.text} ${context}` } });",
        "exports.finish = ({ inputs }) => inputs.name;",
        // Graph runs are asynchronous; Execute Script cannot await, so the result is posted where the test reads it.
        "exports.play = (value) => { graphs.run(assets.list('dialogue')[0], { context: value }).then((result) => { globalThis.__dialogueResult = result; }); return 'started'; };",
      ].join("\n"),
    }, "game.js", { "game.js": { "haptic:extension": "haptic:extension" } }, {}, [
      { guid: "intro-guid", name: "Intro", type: "dialogue", values: {}, graph },
    ]);

    const posted = globalThis as { __dialogueResult?: unknown };
    delete posted.__dialogueResult;
    const scenario = await run("result = extensions.dialogue.play(value);", [dialogue]);

    expect(scenario.diagnostics()).toEqual([]);
    expect(scenario.logs("Probe")).toEqual(["started"]);
    await vi.waitFor(() => expect(posted.__dialogueResult).toBe("Hi 3"));
    delete posted.__dialogueResult;
  });

  it("reports a library that fails to load and still loads the others", async () => {
    const broken = library("broken", { "game.js": "throw new Error('boom');" });
    const base = library("base", { "game.js": "exports.ready = true;" });

    const scenario = await run("result = Object.keys(extensions).join(',');", [broken, base]);

    expect(scenario.diagnostics()).toEqual([
      expect.objectContaining({ severity: "error", message: expect.stringContaining("Extension Broken failed to load: boom") }),
    ]);
    expect(scenario.logs("Probe")).toEqual(["base"]);
  });

  it("let a library reach an instance of its class: set and get its property and fire its event from a promise continuation", async () => {
    // Talker's own Event Graph, compiled by the real compiler: Begin Play binds Heard to On Line, then hands Self to the library.
    const onLine = {
      name: "On Line", classId: "Talker", implicitSelf: true,
      pins: [{ name: "Speaker", typeId: "string", direction: "in" }, { name: "Text", typeId: "string", direction: "in" }],
    };
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        graphNode(registry, "bind", "flow.dispatcher.bind", onLine),
        graphNode(registry, "js", "debug.executeScript", { outputs: [{ name: "result", type: { kind: "string" } }], body: "result = extensions.dialogue.start(ctx.self);" }),
        graphNode(registry, "log", "debug.log", { category: "Probe" }),
        graphNode(registry, "heard", "flow.event.custom", {
          name: "Heard", pins: [{ name: "Who", typeId: "string", direction: "out" }, { name: "Said", typeId: "string", direction: "out" }],
        }),
        graphNode(registry, "who", "debug.log", { category: "Heard" }),
        graphNode(registry, "said", "debug.log", { category: "Heard" }),
      ],
      edges: [
        wire("begin", "execOut", "bind", "execIn"),
        wire("heard", "OutputDelegate", "bind", "event"),
        wire("bind", "execOut", "js", "execIn"),
        wire("js", "execOut", "log", "execIn"),
        wire("js", "out_result", "log", "message"),
        wire("heard", "execOut", "who", "execIn"),
        wire("who", "execOut", "said", "execIn"),
        wire("heard", "Who", "who", "message"),
        wire("heard", "Said", "said", "message"),
      ],
    };
    const dialogue: ExtensionGameLibrary = {
      ...library("dialogue", {
        "game.js": [
          "const { objects } = require('haptic:extension');",
          "exports.start = (self) => {",
          "  const before = objects.get(self, 'dialogue');",
          "  objects.set(self, 'dialogue', 'intro-guid');",
          "  Promise.resolve().then(() => objects.fire(self, 'onLine', { text: objects.require(self, 'dialogue'), speaker: 'Ada' }));",
          "  return before;",
          "};",
        ].join("\n"),
      }, "game.js", { "game.js": { "haptic:extension": "haptic:extension" } }),
      // As the editor links Talker: the variable is the property's display name, the dispatcher jsIdent of the event's.
      classes: [{
        id: "Talker", displayName: "Talker",
        properties: [{ id: "dialogue", variable: "Dialogue", displayName: "Dialogue", required: true }],
        events: [{ id: "onLine", dispatcher: jsIdent(onLine.name), pins: ["speaker", "text"] }],
      }],
    };

    const scenario = await startGraphScenario({
      scripts: [compileClassScript({ registry, classId: "Talker", graph, variables: [{ name: "Dialogue", type: "string", defaultValue: "none" }] })],
      actors: [createActor("talker", "Talker", { classId: "Talker" })],
      runtime: { extensionLibraries: [dialogue] },
    });
    await scenario.tick();
    const talker = scenario.runtime.getWorld().findActor("talker")!;
    scenario.stop();

    expect(scenario.diagnostics()).toEqual([]);
    expect(scenario.logs("Probe")).toEqual(["none"]);
    expect(talker.getVariable("$Dialogue")).toBe("intro-guid");
    expect(scenario.logs("Heard")).toEqual(["Ada", "intro-guid"]);
  });

  it("fire nothing, and throw nothing, once the script host is disposed", async () => {
    const posted = globalThis as { __fireLater?: (self: unknown) => void };
    const host = new ScriptHost({
      log: () => undefined, print: () => undefined, destroyActor: () => undefined,
      executeConsoleCommand: () => ({ success: true, output: "" }), delay: async () => undefined, reportError: () => undefined,
      extensionLibraries: [{
        ...library("dialogue", {
          "game.js": "const { objects } = require('haptic:extension');\nglobalThis.__fireLater = (self) => objects.fire(self, 'onDone');",
        }, "game.js", { "game.js": { "haptic:extension": "haptic:extension" } }),
        classes: [{ id: "Talker", displayName: "Talker", properties: [], events: [{ id: "onDone", dispatcher: "On_Done", pins: [] }] }],
      }],
    });
    await host.replaceScripts([]);
    const fired = vi.spyOn(host, "fireDispatcher");
    const talker = new EngineObject({ classId: "Talker" });

    posted.__fireLater!(talker);
    expect(fired).toHaveBeenCalledWith(talker, "On_Done", []);
    fired.mockClear();
    host.dispose();
    expect(() => posted.__fireLater!(talker)).not.toThrow();
    expect(fired).not.toHaveBeenCalled();
    delete posted.__fireLater;
  });

  it("reach the runtime from the worker load message", () => {
    const base = library("base", { "game.js": "exports.ready = true;" });
    expect(runtimeOptionsFromLoadControl({ type: "load", seed: 1, sceneAssetGuid: "scene", extensionLibraries: [base] }).extensionLibraries).toEqual([base]);
  });
});
