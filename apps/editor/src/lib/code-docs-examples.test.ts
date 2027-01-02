/**
 * Every code example of the user docs, proven: each Code example compiles with the real Code compiler beside the
 * assets its prose names, with no error and no warning the prose does not announce; an external editor accepts it
 * against the generated `haptic.d.ts`; and where the prose states what it does, it runs headlessly and does exactly
 * that. Execute Script bodies compile and run through the Execute Script node. A block is found by a stable key
 * (page › heading › number) and must be registered below: a new block without an entry fails, as does an entry
 * whose block is gone. Examples another area's test already runs name that test file, which reads the block by
 * the same key.
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { classHeaderMeta, createDefaultScene, ENGINE_DEFAULT_ACTOR_CLASS_IDS, UNITS_PER_METRE, type GraphClassMemberPin, type SerializedGraph } from "@haptic/core";
import { ENGINE_CODE_BASE_CLASSES, codeBaseMembersFor, type Actor } from "@haptic/object-model";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { compileGraph, validateGraphs, type GraphNode, type LogicGraph, type NodeRegistry } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { docsCodeBlock, docsCodeBlocks, type DocsCodeBlock } from "../testing/code-docs-examples";
import type { ClassAssetRef } from "./class-asset-lookup";
import { loadCodeTools } from "./code-tools";
import { scriptContextMemberNames } from "./code-completions";
import { codeIdeEngineApiNow } from "./code-ide-engine-api";
import { codeIdeTypesInput, hapticDts, ideTsconfig } from "./code-ide-types";
import { codeEngineMemberStub, codeEngineMemberStubs } from "./code-override-completions";
import { codeNodeApi } from "./code-api";
import { engineClassDisplayName } from "./code-members";
import type { GlobalEventCatalogEntry } from "./global-event-catalog";
import { typeScriptStripperFor } from "./typescript-strip";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { savedCodeHeader } from "../testing/saved-code-header";
import { codeParentCatalog } from "./code-header";
import { compileGraphDocument } from "../services/script-compiler";

type CodeDoc = { name: string; parent: string; source: string };
type GraphDoc = { name: string; parent: string; graph: SerializedGraph };
type HeaderAsset = ClassAssetRef & { path: string };

/** A project around one example: its Code documents (the example among them), graph Classes and other assets. */
type Project = {
  code: CodeDoc[];
  graphs?: GraphDoc[];
  /** Headers of the other assets the code names: Script Interfaces, Input assets, Global Events, Textures. */
  assets?: HeaderAsset[];
  globalEvents?: GlobalEventCatalogEntry[];
};

type Compiled = { bundles: ScriptBundleEntry[]; graphs: ScriptBundleEntry[] };

type CodeExample = {
  /** The project the example compiles in, given the block's text. */
  project: (text: string) => Project;
  /** Warnings the prose says the example gives; any other warning fails. */
  warnings?: string[];
  /** Runs the compiled example and asserts what the prose says it does. */
  run?: (compiled: Compiled, project: Project) => Promise<void>;
  /** The test file (beside this one) that runs the example, reading it by its key. */
  ranBy?: string;
};

type ExecuteScriptExample = {
  /** The Execute Script node's pins as the prose names them, and the values to run it with. */
  executeScript: { inputs: Record<string, [kind: "float", value: number]>; outputs: Record<string, "float" | "bool"> };
  /** The outputs, in the order of `outputs`, the run must give. */
  expected: unknown[];
  /** Module-level names the body reads, as a game provides them (an extension library). */
  scope?: Record<string, unknown>;
};

/** Code examples a page holds that are not Code or Execute Script: they run elsewhere, with a reason. */
type OtherCode = { notCode: string };

type Entry = CodeExample | ExecuteScriptExample | OtherCode;

const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}.${sourceHandle}-${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });
const EXEC: GraphClassMemberPin[] = [{ name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }];

/** A class-body fragment inside a minimal class of `parent`, after the supporting `fields` its section implies. */
const inClass = (name: string, parent: string, text: string, fields: readonly string[] = []) =>
  `export default class ${name} extends ${parent} {\n${fields.map((field) => `  ${field}\n`).join("")}${fields.length ? "\n" : ""}${text.split("\n").map((line) => line ? `  ${line}` : line).join("\n")}}\n`;
const doc = (name: string, parent: string, source: string): CodeDoc => ({ name, parent, source });
const block = (key: string) => docsCodeBlock(key);

/** The graph Class Door of Other objects: variable Is Open, function Open By (Degrees → Total), latent Open Slowly. */
const OPEN_PINS: GraphClassMemberPin[] = [...EXEC, { name: "Degrees", typeId: "float", direction: "in" }, { name: "Total", typeId: "float", direction: "out" }];
const SLOW_PINS: GraphClassMemberPin[] = [...EXEC, { name: "Seconds", typeId: "float", direction: "in" }, { name: "Total", typeId: "float", direction: "out" }];
const GRAPH_DOOR: GraphDoc = { name: "Door", parent: "Actor", graph: {
  nodes: [], edges: [],
  members: [
    { id: "v-open", kind: "variable", name: "Is Open", typeId: "bool", defaultValue: false },
    { id: "fn-open", kind: "function", name: "Open By", pins: OPEN_PINS },
    { id: "fn-slow", kind: "function", name: "Open Slowly", pins: SLOW_PINS },
  ],
  functionGraphs: {
    "fn-open": {
      nodes: [node("in", "flow.function.input", { __protected: true, pins: OPEN_PINS }), node("out", "flow.function.output", { __protected: true, pins: OPEN_PINS })],
      edges: [edge("in", "exec", "out", "then"), edge("in", "Degrees", "out", "Total")],
    },
    "fn-slow": {
      nodes: [
        node("in", "flow.function.input", { __protected: true, pins: SLOW_PINS }),
        node("delay", "timers.delay", { duration: 0.01 }),
        node("out", "flow.function.output", { __protected: true, pins: SLOW_PINS }),
      ],
      edges: [edge("in", "exec", "delay", "execIn"), edge("delay", "execOut", "out", "then"), edge("in", "Seconds", "out", "Total")],
    },
  },
} };

/** The Code class Minion of Other objects: a `health` field and a `hurt` method. */
const MINION = doc("Minion", "Actor", `export default class Minion extends Actor {
  health: number = 10;

  hurt(amount: number): number {
    this.health -= amount;
    return this.health;
  }
}
`);

/** The Script Interface Interactable of Interfaces: Interact (input By) and Get Weight (output Weight). */
const INTERACTABLE: HeaderAsset = { path: "assets/Interactable.scriptinterface.hasset", header: { type: "ScriptInterface", name: "Interactable", guid: "interactable", payload: {
  guid: "interactable", name: "Interactable", methods: [
    { name: "Interact", pins: [{ name: "By", typeId: "string", direction: "in" }] },
    { name: "Get Weight", pins: [{ name: "Weight", typeId: "float", direction: "out" }] },
  ],
} } };

/** The Code Game Subsystem ScoreSubsystem of Subsystems: a `score` field and an `addScore` method. */
const SCORE_SUBSYSTEM = doc("ScoreSubsystem", "GameSubsystem", `export default class ScoreSubsystem extends GameSubsystem {
  score: number = 0;

  addScore(amount: number): number {
    this.score += amount;
    return this.score;
  }
}
`);

/** The graph Function Library MathLib of Function Libraries: Echo, Pair and the latent Slow Echo. */
const ECHO_PINS: GraphClassMemberPin[] = [...EXEC, { name: "Value", typeId: "float", direction: "in" }, { name: "Result", typeId: "float", direction: "out" }];
const PAIR_PINS: GraphClassMemberPin[] = [...EXEC, { name: "Text", typeId: "string", direction: "in" }, { name: "First", typeId: "string", direction: "out" }, { name: "Second", typeId: "int", direction: "out" }];
const MATH_LIB: GraphDoc = { name: "MathLib", parent: "FunctionLibrary", graph: {
  nodes: [], edges: [],
  members: [
    { id: "fn-echo", kind: "function", name: "Echo", pins: ECHO_PINS },
    { id: "fn-pair", kind: "function", name: "Pair", pins: PAIR_PINS },
    { id: "fn-slow", kind: "function", name: "Slow Echo", pins: ECHO_PINS },
  ],
  functionGraphs: {
    "fn-echo": {
      nodes: [node("in", "flow.function.input", { __protected: true, pins: ECHO_PINS }), node("out", "flow.function.output", { __protected: true, pins: ECHO_PINS })],
      edges: [edge("in", "exec", "out", "then"), edge("in", "Value", "out", "Result")],
    },
    "fn-pair": {
      nodes: [node("in", "flow.function.input", { __protected: true, pins: PAIR_PINS }), node("out", "flow.function.output", { __protected: true, pins: PAIR_PINS, "default:Second": 2 })],
      edges: [edge("in", "exec", "out", "then"), edge("in", "Text", "out", "First")],
    },
    "fn-slow": {
      nodes: [
        node("in", "flow.function.input", { __protected: true, pins: ECHO_PINS }),
        node("delay", "timers.delay", { duration: 0.01 }),
        node("out", "flow.function.output", { __protected: true, pins: ECHO_PINS }),
      ],
      edges: [edge("in", "exec", "delay", "execIn"), edge("delay", "execOut", "out", "then"), edge("in", "Value", "out", "Result")],
    },
  },
} };
const HELPERS = doc("Helpers", "FunctionLibrary", `export default class Helpers extends FunctionLibrary {
  clamp01(x: number): number {
    return Math.min(1, Math.max(0, x));
  }
}
`);

/** Asset headers a literal reference names; the placeholders of the page's references are replaced by these. */
const asset = (path: string, type: string, guid: string): HeaderAsset => ({ path, header: { type, name: path.slice(path.lastIndexOf("/") + 1, path.indexOf(".")), guid } });
const CLICK = asset("assets/Sounds/Click.hasset", "Audio", "click");
const JUMP = asset("assets/Jump.inputaction.hasset", "InputAction", "jump");
const MOVE = asset("assets/Move.inputaxis.hasset", "InputAxis", "move");
const LOOK = asset("assets/Look.inputaxis.hasset", "InputAxis", "look");
const SCORED: GlobalEventCatalogEntry = { guid: "scored", name: "Scored", fields: [{ id: "f-points", name: "Points", typeId: "float" }] };
const SCORED_ASSET = asset("assets/Scored.globalevent.hasset", "GlobalEvent", "scored");
const ENEMY_CLASS: GraphDoc = { name: "Enemy", parent: "Actor", graph: { nodes: [], edges: [], members: [] } };

/**
 * How every code block of the docs runs. Keys are `page › heading › number`; see the file comment.
 */
const REGISTRY: Record<string, Entry> = {
  "input/mouse-look.md › The same in Code › 1": {
    project: (text) => ({
      code: [doc("MouseLook", "ActorComponent", text.replace("assets/Look.inputaxis.hasset#8c02…", "assets/Look.inputaxis.hasset#look"))],
      assets: [LOOK],
    }),
    ranBy: "code-input.test.ts",
  },
  "scripting/code.md › Write a class › 1": {
    project: (text) => ({ code: [doc("Door", "Actor", text), YAW_PROBE] }),
    run: async ({ bundles }) => {
      const run = await session(bundles);
      try {
        run.runtime.spawnScriptedActor({ classId: "Door" });
        run.runtime.spawnScriptedActor({ classId: "YawProbe" });
        await run.tick(3);
        expect(run.errors()).toEqual([]);
        // 90 degrees a second, a quarter second a tick.
        expect(run.logs()).toEqual(["Door ready", "yaw 22.5", "yaw 45.0", "yaw 67.5"]);
      } finally {
        run.runtime.stop();
      }
    },
  },
  "scripting/code.md › Component events › 1": {
    project: (text) => ({ code: [doc("Sensor", "Actor", text)] }),
    ranBy: "code-component-events.test.ts",
  },
  "scripting/code.md › Debug Commands › 1": {
    project: (text) => ({ code: [doc("Heal", "DebugCommand", text)] }),
    run: async ({ bundles }) => {
      const { consoleCommand } = await savedCodeHeader({ source: block("scripting/code.md › Debug Commands › 1") }, "DebugCommand", [], "Heal");
      expect(consoleCommand).toMatchObject({ name: "heal player", description: "Restores full health.", category: "Cheats" });
      // Play answers the command's class preload once its script is loaded, as here.
      const runtime: RuntimeDriver = createInProcessRuntime({
        seed: 1, preferSoftwarePhysics: true, classAssetGuids: { Heal: "Heal-guid" },
        consoleCommands: [{ ...consoleCommand!, classId: "Heal", assetGuid: "Heal-guid" }], playSceneGuid: "scene", playScene: createDefaultScene(),
        onCommand: (command) => {
          if (command.type === "assetPreload") queueMicrotask(() => runtime.notifyAssetPreloadResult({ preloadId: command.preloadId, success: true }));
        },
      });
      try {
        await runtime.loadScripts(bundles.map((bundle) => ({ ...bundle, assetGuid: `${bundle.classId}-guid` })));
        runtime.setAssetLoadStates([{ guid: "Heal-guid", state: "ready" }]);
        await runtime.realizePlayWorld();
        runtime.start();
        // The output is what run returns; mode is optional and its default is set.
        expect(await runtime.executeConsoleCommandAsync("heal player 5 add")).toEqual({ success: true, output: "add 5" });
        expect(await runtime.executeConsoleCommandAsync("heal player 5")).toEqual({ success: true, output: "set 5" });
      } finally {
        runtime.stop();
      }
    },
  },
  "scripting/code.md › The object and the script API › 1": {
    project: (text) => ({ code: [doc("Waiter", "Actor", inClass("Waiter", "Actor", text))] }),
    run: async ({ bundles }) => {
      const run = await session(bundles);
      try {
        run.runtime.spawnScriptedActor({ classId: "Waiter" });
        await run.tick(10);
        expect(run.errors()).toEqual([]);
        // Two seconds are eight quarter-second ticks.
        expect(run.timedLogs()).toEqual(["8 two seconds later"]);
      } finally {
        run.runtime.stop();
      }
    },
  },
  "scripting/code.md › Override with auto-complete › 1": {
    project: (text) => ({ code: [doc("Mover", "Actor", inClass("Mover", "Actor", text))] }),
    // Choosing Set Actor Location in the list writes exactly this method.
    run: async () => {
      codeIdeEngineApiNow();
      const stub = codeEngineMemberStubs("Actor").find((member) => member.name === "setActorLocation")!;
      expect(`${codeEngineMemberStub(stub, "")}\n`).toBe(block("scripting/code.md › Override with auto-complete › 1"));
    },
  },
  "scripting/code.md › Members you inherit › 1": {
    project: (text) => ({ code: [doc("Door", "Actor", text), YAW_PROBE] }),
    run: async ({ bundles }) => {
      const run = await session(bundles);
      try {
        const door = run.runtime.spawnScriptedActor({ classId: "Door" })!;
        run.runtime.spawnScriptedActor({ classId: "YawProbe" });
        const fallen = run.runtime.spawnScriptedActor({ classId: "Door", transform: at(0, -20 * UNITS_PER_METRE, 0) })!;
        await run.tick(2);
        expect(run.errors()).toEqual([]);
        expect(run.logs()).toEqual(["yaw 22.5", "yaw 45.0"]);
        // Below -10 the door destroys itself; the other stays.
        expect([door.destroyed, fallen.destroyed]).toEqual([false, true]);
      } finally {
        run.runtime.stop();
      }
    },
  },
  "scripting/code.md › Calling engine functions › 1": {
    project: (text) => ({ code: [doc("Clicker", "Actor", inClass("Clicker", "Actor", text, ["clickSound: Audio | null = null;"]))] }),
  },
  "scripting/code.md › Using assets in code › 1": {
    project: (text) => ({
      code: [doc("Spawner", "Actor", inClass("Spawner", "Actor", text
        .replace("assets/Sounds/Click.hasset#3f2a…", "assets/Sounds/Click.hasset#click")
        .replace("assets/Enemy.class.hasset#91c4…", "assets/Enemy.class.hasset#Enemy")))],
      graphs: [ENEMY_CLASS],
      assets: [CLICK],
    }),
  },
  "scripting/code.md › Global Events in code › 1": {
    project: (text) => ({
      code: [doc("Scorer", "Actor", inClass("Scorer", "Actor", text.replaceAll("assets/Scored.globalevent.hasset#4b1e…", "assets/Scored.globalevent.hasset#scored"), ["score: number = 0;"]))],
      assets: [SCORED_ASSET], globalEvents: [SCORED],
    }),
    run: async ({ bundles }) => {
      const run = await session(bundles);
      try {
        const scorer = run.runtime.spawnScriptedActor({ classId: "Scorer" })!;
        await run.tick();
        run.act(scorer, "Add_Points", { Points: 3 });
        run.act(scorer, "Add_Points", { Points: 4 });
        await run.tick();
        expect(run.errors()).toEqual([]);
        expect(scorer.getVariable("$Score")).toBe(7);
      } finally {
        run.runtime.stop();
      }
    },
  },
  "input/rebinding.md › Rebinding nodes › 1": {
    project: (text) => ({
      code: [doc("Runner", "Actor", inClass("Runner", "Actor",
        `override beginPlay() {\n  ${text.replace("assets/Jump.inputaction.hasset#4b1e…", "assets/Jump.inputaction.hasset#jump")}\n}`))],
      assets: [JUMP],
    }),
    ranBy: "code-input.test.ts",
  },
  "scripting/code.md › Input in code › 1": {
    project: (text) => ({
      code: [doc("Runner", "Actor", inClass("Runner", "Actor", text
        .replaceAll("assets/Jump.inputaction.hasset#4b1e…", "assets/Jump.inputaction.hasset#jump")
        .replaceAll("assets/Move.inputaxis.hasset#77aa…", "assets/Move.inputaxis.hasset#move")))],
      assets: [JUMP, MOVE],
    }),
    ranBy: "code-input.test.ts",
  },
  "scripting/code.md › Timers › 1": {
    project: (text) => ({ code: [doc("Blinker", "Actor", text)] }),
    ranBy: "code-timers.test.ts",
  },
  "scripting/code.md › Save games in code › 1": {
    project: (text) => ({ code: [doc("Progress", "GameInstance", text)] }),
    ranBy: "code-save-game.test.ts",
  },
  "scripting/code.md › Save games in code › 2": {
    project: (text) => ({ code: [doc("Levels", "GameInstance", text)] }),
    ranBy: "code-save-game.test.ts",
  },
  "scripting/code.md › Variables and starting values › 1": {
    project: (text) => ({ code: [doc("Door", "Actor", inClass("Door", "Actor", text))] }),
    // Graphs, the Inspector and save games see each field under its name in Title Case, with its type.
    run: async (_compiled, project) => {
      const { meta } = await savedCodeHeader({ source: project.code[0]!.source }, "Actor", [], "Door");
      expect(meta.variables.map((variable) => [variable.name, variable.typeId, variable.defaultValue]))
        .toEqual([["Health", "float", 100], ["Label", "string", "Door"], ["Spawn Point", "vec3", { x: 0, y: 1, z: 0 }]]);
    },
  },
  "scripting/code.md › Call it from graphs › 1": {
    project: (text) => ({ code: [doc("Door", "Actor", inClass("Door", "Actor", text, ["openSpeed: number = 90;"]))] }),
    // A graph calls it as Open By, with a Degrees input and a Return Value output.
    run: async (_compiled, project) => {
      const { meta } = await savedCodeHeader({ source: project.code[0]!.source }, "Actor", [], "Door");
      expect(meta.functions.map((fn) => [fn.name, fn.pins.filter((pin) => pin.typeId !== "exec").map((pin) => `${pin.direction} ${pin.name}: ${pin.typeId}`), Boolean(fn.async)])).toEqual([
        ["Open By", ["in Degrees: float", "out Return Value: float"], false],
      ]);
    },
  },
  "scripting/code.md › Seal a method › 1": {
    project: (text) => ({ code: [doc("Door", "Actor", text)] }),
    // Graphs still call Open, but a child Class's Functions menu does not offer it, and an override of it is reported.
    run: async (_compiled, project) => {
      const { meta } = await savedCodeHeader({ source: project.code[0]!.source }, "Actor", [], "Door");
      expect(meta.functions.map((fn) => [fn.name, fn.overridable === true, fn.sealed === true])).toEqual([["Open", false, true]]);
    },
  },
  "scripting/code.md › Async methods › 1": {
    project: (text) => ({ code: [doc("Door", "Actor", inClass("Door", "Actor", text, ["openSpeed: number = 90;"]))] }),
    // A graph's Call waits for it, and its Return Value is a number.
    run: async (_compiled, project) => {
      const { meta } = await savedCodeHeader({ source: project.code[0]!.source }, "Actor", [], "Door");
      expect(meta.functions.map((fn) => [fn.name, fn.pins.filter((pin) => pin.typeId !== "exec").map((pin) => `${pin.direction} ${pin.name}: ${pin.typeId}`), Boolean(fn.async)])).toEqual([
        ["Open Slowly", ["in Seconds: float", "out Return Value: float"], true],
      ]);
    },
  },
  "scripting/code.md › Await or return async methods › 1": {
    project: (text) => ({ code: [doc("Gate", "Actor", inClass("Gate", "Actor", `${text}\noverride tick() {\n  this.opened.call();\n  this.opened.unbindAll();\n}\n`))] }),
    run: async ({ bundles }) => {
      const run = await session(bundles);
      try {
        run.runtime.spawnScriptedActor({ classId: "Gate", transform: at(0, 3, 0) });
        await run.tick(5);
        // Both methods still have the engine after their wait: the awaited one and the one the handler returned.
        expect(run.errors()).toEqual([]);
        expect(run.logs()).toEqual(["started 3", "opened 3"]);
      } finally {
        run.runtime.stop();
      }
    },
  },
  "scripting/code.md › Other objects › 1": {
    project: (text) => ({ code: [MINION, doc("Spawner", "Actor", text)], graphs: [GRAPH_DOOR] }),
    ranBy: "code-other-objects.test.ts",
  },
  "scripting/code.md › Components in code › 1": {
    project: (text) => ({ code: [doc("Hero", "Actor", text)] }),
    ranBy: "code-component-members.test.ts",
  },
  "scripting/code.md › Components in code › 2": {
    project: (text) => ({ code: [doc("Volume", "SceneLayerActor", text)] }),
    ranBy: "code-component-members.test.ts",
  },
  "scripting/code.md › Components by name › 1": {
    project: (text) => ({ code: [doc("MenuCode", "SceneLayerActor", text)] }),
    ranBy: "code-component-members.test.ts",
  },
  "scripting/code.md › Interfaces › 1": {
    project: (text) => ({ code: [doc("Door", "Actor", text)], assets: [INTERACTABLE] }),
    ranBy: "code-interfaces.test.ts",
  },
  "scripting/code.md › Interfaces › 2": {
    project: (text) => ({ code: [doc("Door", "Actor", block("scripting/code.md › Interfaces › 1")), doc("Guard", "Actor", inClass("Guard", "Actor", text))], assets: [INTERACTABLE] }),
    ranBy: "code-interfaces.test.ts",
  },
  "scripting/code.md › Subsystems › 1": {
    project: (text) => ({ code: [SCORE_SUBSYSTEM, doc("Scorer", "Actor", inClass("Scorer", "Actor", text))] }),
    ranBy: "code-subsystems.test.ts",
  },
  "scripting/code.md › Function Libraries › 1": {
    project: (text) => ({ code: [HELPERS, doc("Scorer", "Actor", text)], graphs: [MATH_LIB] }),
    ranBy: "code-function-libraries.test.ts",
  },
  "scripting/code.md › Event Dispatchers › 1": {
    project: (text) => ({ code: [doc("Enemy", "Actor", text)] }),
    ranBy: "code-dispatchers.test.ts",
  },
  "scripting/code.md › Event Dispatchers › 2": {
    project: (text) => ({ code: [doc("Enemy", "Actor", block("scripting/code.md › Event Dispatchers › 1")), doc("Scoreboard", "Actor", text)] }),
    ranBy: "code-dispatchers.test.ts",
  },
  "scripting/code.md › Another object's dispatcher › 1": {
    project: (text) => ({ code: [doc("Caption", "Actor", text)] }),
    ranBy: "code-dispatchers.test.ts",
  },
  "scripting/typescript.md › Write the body › 1": {
    executeScript: { inputs: { health: ["float", 30], damage: ["float", 45] }, outputs: { newHealth: "float", died: "bool" } },
    expected: [0, true],
  },
  "scripting/typescript.md › Write the body › 2": {
    executeScript: { inputs: { health: ["float", 200], damage: ["float", 60] }, outputs: { newHealth: "float", died: "bool" } },
    // 60 is critical, so it counts twice.
    expected: [80, false],
  },
  "scripting/typescript.md › Extension libraries › 1": {
    executeScript: { inputs: { humidity: ["float", 0.8] }, outputs: { chance: "float" } },
    scope: { extensions: { weather: { rainChance: (humidity: number) => humidity / 2 } } },
    expected: [0.4],
  },
};

/** Pages whose code blocks are not Code assets or Execute Script bodies, and the tests that cover them instead. */
const OTHER_PAGES: Record<string, OtherCode> = {
  "projects/extensions.md": { notCode: "Project extension modules, run by the extension service's tests." },
};

/** Logs the yaw of the project's Door every tick, after the Door's own tick. */
const YAW_PROBE = doc("YawProbe", "Actor", `export default class YawProbe extends Actor {
  override tick(deltaSeconds: number) {
    const door = Engine.Actor.getActorOfClass(Door);
    this.log("yaw", Engine.Transform.getActorRotation(door).yaw.toFixed(1));
  }
}
`);

const at = (x: number, y: number, z: number) => ({ position: { x, y, z }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });

const settle = async () => { for (let turn = 0; turn < 4; turn++) await new Promise((resolve) => setTimeout(resolve, 0)); };

/** A headless Play session at a quarter second a tick: Code logs, errors, ticks and graph-style calls on an object. */
async function session(scripts: readonly ScriptBundleEntry[]) {
  const commands: Array<{ command: CommandMessage; tick: number }> = [];
  let tick = 0;
  const runtime: RuntimeDriver = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 0.25, onCommand: (command) => commands.push({ command, tick }),
    playSceneGuid: "docs", playScene: createDefaultScene(),
  });
  await runtime.loadScripts(scripts.map((bundle) => bundle.assetGuid.startsWith("assets/") ? { ...bundle, assetGuid: `${bundle.classId}-guid` } : bundle));
  await runtime.realizePlayWorld();
  runtime.start();
  const host = (runtime as unknown as { scriptHost: {
    createContext(self: unknown, dt: number, tick: number): { invokeCustomEvent(target: unknown, name: string, args: Record<string, unknown>): void };
    invokeEngineFunction(self: unknown, name: string, args: Record<string, unknown>): unknown;
  } }).scriptHost;
  const codeLogs = () => commands.filter(({ command }) => command.type === "log" && command.severity === "log" && command.category === "Code");
  return {
    runtime,
    logs: () => codeLogs().map(({ command }) => (command as { message: string }).message),
    timedLogs: () => codeLogs().map(({ command, tick: at }) => `${at} ${(command as { message: string }).message}`),
    errors: () => commands.flatMap(({ command }) => command.type === "diagnostic" ? [command.message] : command.type === "log" && command.severity === "error" ? [command.message] : []),
    tick: async (count = 1) => { for (let index = 0; index < count; index++) { tick += 1; runtime.tick(); await settle(); } },
    act: (target: Actor, name: string, args: Record<string, unknown> = {}) => {
      if (host.invokeEngineFunction(target, name, args) === null) host.createContext(target, 0, 0).invokeCustomEvent(target, name, args);
    },
  };
}

const graphHeader = (graph: GraphDoc): HeaderAsset =>
  ({ path: `assets/${graph.name}.class.hasset`, header: { type: "Class", name: graph.name, parentClass: graph.parent, guid: graph.name, payload: classHeaderMeta(graph.graph) } });
const codeHeader = (code: CodeDoc): HeaderAsset =>
  ({ path: `assets/${code.name}.code.hasset`, header: { type: "Code", name: code.name, parentClass: code.parent, guid: code.name, payload: { codeClassName: code.name } } });

/** Compiles the project's Code as Play does, its graph Classes beside it. */
async function compileProject(project: Project) {
  const tools = await loadCodeTools();
  const graphs = project.graphs ?? [];
  const parents = new Map([...project.code, ...graphs].map((entry) => [entry.name, entry.parent]));
  const headers = [...project.code.map(codeHeader), ...graphs.map(graphHeader), ...project.assets ?? []];
  const types = new Map(headers.map((entry) => [entry.header.guid, entry.header.type]));
  const result = compileCodeDocumentsWith(tools, project.code.map((code) => ({ path: `assets/${code.name}.code.hasset`, parentClassId: code.parent, content: { source: code.source } })), {
    parentOf: (id) => parents.get(id) ?? null,
    codeClassIds: new Set(project.code.map((code) => code.name)),
    parentCatalog: codeParentCatalog(headers),
    assetOf: (guid) => types.has(guid) ? { type: types.get(guid)! } : undefined,
    globalEvents: project.globalEvents ?? [],
  });
  const graphBundles = graphs.map((graph) => compileGraphDocument(graph.graph, { path: `assets/${graph.name}.class.hasset`, parentClassId: graph.parent })!);
  return { ...result, graphs: graphBundles };
}

/** Lib files are read once for every program. */
const libFiles = new Map<string, ts.SourceFile | undefined>();

/** What an external editor reports for the project's Code, against the `haptic.d.ts` and `tsconfig.json` Haptic writes. */
function typeCheck(project: Project): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), "haptic-docs-examples-"));
  try {
    mkdirSync(path.join(dir, "assets"));
    const headers = [...project.code.map(codeHeader), ...(project.graphs ?? []).map(graphHeader), ...project.assets ?? []];
    writeFileSync(path.join(dir, "haptic.d.ts"), hapticDts(codeIdeTypesInput(headers, scriptContextMemberNames(), undefined, codeIdeEngineApiNow())));
    for (const code of project.code) writeFileSync(path.join(dir, "assets", `${code.name}.ts`), code.source);
    const { options } = ts.convertCompilerOptionsFromJson((JSON.parse(ideTsconfig()) as { compilerOptions: unknown }).compilerOptions, dir);
    const host = ts.createCompilerHost(options);
    const read = host.getSourceFile.bind(host);
    host.getSourceFile = (fileName, language, onError, create) => {
      if (!fileName.includes("/typescript/lib/")) return read(fileName, language, onError, create);
      if (!libFiles.has(fileName)) libFiles.set(fileName, read(fileName, language, onError, create));
      return libFiles.get(fileName);
    };
    const program = ts.createProgram([path.join(dir, "haptic.d.ts"), ...project.code.map((code) => path.join(dir, "assets", `${code.name}.ts`))], options, host);
    return ts.getPreEmitDiagnostics(program).map((entry) =>
      `${entry.file ? path.basename(entry.file.fileName) : ""}: ${ts.flattenDiagnosticMessageText(entry.messageText, "\n")}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Compiles an Execute Script body as the node does, with the pins its prose names, runs it and returns its outputs. */
async function runExecuteScript(registry: NodeRegistry, text: string, example: ExecuteScriptExample): Promise<{ parseErrors: string[]; outputs: unknown[] }> {
  const pinType = (kind: string) => ({ kind });
  const graphNode = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode =>
    ({ id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties });
  const outputs = Object.keys(example.executeScript.outputs);
  const graph: LogicGraph = {
    id: "g", kind: "event",
    nodes: [
      graphNode("entry", "flow.entry"),
      graphNode("ts", "debug.executeScript", {
        inputs: Object.entries(example.executeScript.inputs).map(([name, [kind]]) => ({ name, type: pinType(kind) })),
        outputs: Object.entries(example.executeScript.outputs).map(([name, kind]) => ({ name, type: pinType(kind) })),
        ...Object.fromEntries(Object.entries(example.executeScript.inputs).map(([name, [, value]]) => [`default:in_${name}`, value])),
        body: text,
      }),
      ...outputs.map((_, index) => graphNode(`log${index}`, "debug.log")),
    ],
    edges: [
      { id: "e-entry", sourceNodeId: "entry", sourcePinId: "execOut", targetNodeId: "ts", targetPinId: "execIn" },
      ...outputs.flatMap((name, index) => [
        { id: `e-exec${index}`, sourceNodeId: index === 0 ? "ts" : `log${index - 1}`, sourcePinId: "execOut", targetNodeId: `log${index}`, targetPinId: "execIn" },
        { id: `e-value${index}`, sourceNodeId: "ts", sourcePinId: `out_${name}`, targetNodeId: `log${index}`, targetPinId: "message" },
      ]),
    ],
  };
  const strip = await typeScriptStripperFor([{ nodes: [{ type: "debug.executeScript", data: { body: text } }] }]);
  const parseErrors = validateGraphs([graph], { assetGuid: "a" }, { registry, ...(strip ? { transformScriptBody: strip } : {}) })
    .filter((entry) => entry.nodeId === "ts" && entry.severity === "error").map((entry) => entry.message);
  const compiled = compileGraph(graph, { assetGuid: "a", registry, ...(strip ? { transformScriptBody: strip } : {}) });
  const scope = example.scope ?? {};
  const module = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  const run = new Function(...Object.keys(scope), `${module}\nreturn run;`)(...Object.values(scope)) as (ctx: unknown) => unknown;
  const logged: unknown[] = [];
  await run({ formatValue: (value: unknown) => value, log: (_severity: string, _category: string, value: unknown) => logged.push(value) });
  return { parseErrors, outputs: logged };
}

const isCode = (entry: Entry): entry is CodeExample => "project" in entry;
const isExecuteScript = (entry: Entry): entry is ExecuteScriptExample => "executeScript" in entry;
const blocks = docsCodeBlocks();
const registered = (entry: DocsCodeBlock) => REGISTRY[entry.key] ?? OTHER_PAGES[entry.page];

describe("the docs' code examples registry", () => {
  it("has an entry for every code block of the docs, and a block for every entry", () => {
    const unregistered = blocks.filter((entry) => !registered(entry)).map((entry) =>
      `${entry.key}: add an entry to REGISTRY in code-docs-examples.test.ts saying how it compiles and runs (or its page to OTHER_PAGES).`);
    expect(unregistered).toEqual([]);
    const keys = new Set(blocks.map((entry) => entry.key));
    expect(Object.keys(REGISTRY).filter((key) => !keys.has(key)).map((key) => `${key}: the block is gone; remove or rename its entry.`)).toEqual([]);
    const pages = new Set(blocks.map((entry) => entry.page));
    expect(Object.keys(OTHER_PAGES).filter((page) => !pages.has(page))).toEqual([]);
  });

  it("names, for every example another test runs, a test that reads it by its key", () => {
    const missing = Object.entries(REGISTRY).flatMap(([key, entry]) => {
      if (!isCode(entry) || !entry.ranBy) return [];
      const source = readFileSync(new URL(`./${entry.ranBy}`, import.meta.url), "utf8");
      return source.includes(`docsCodeBlock("${key}")`) ? [] : [`${entry.ranBy} does not run ${key}`];
    });
    expect(missing).toEqual([]);
  });
});

describe.each(Object.entries(REGISTRY).filter(([, entry]) => isCode(entry)) as Array<[string, CodeExample]>)("the docs example %s", (key, example) => {
  const project = () => example.project(block(key));

  it("compiles with no errors, and no warnings but those its prose announces", async () => {
    const { diagnostics } = await compileProject(project());
    expect(diagnostics.filter((entry) => entry.severity === "error").map((entry) => entry.message)).toEqual([]);
    expect(diagnostics.filter((entry) => entry.severity === "warning").map((entry) => entry.message)).toEqual(example.warnings ?? []);
  });

  it("is accepted by an external editor against haptic.d.ts", () => {
    expect(typeCheck(project())).toEqual([]);
  }, 60_000);

  if (example.run) {
    it("does what its prose says", async () => {
      const compiled = await compileProject(project());
      await example.run!({ bundles: [...compiled.graphs, ...compiled.bundles], graphs: compiled.graphs }, project());
    });
  }
});

describe.each(Object.entries(REGISTRY).filter(([, entry]) => isExecuteScript(entry)) as Array<[string, ExecuteScriptExample]>)("the Execute Script example %s", (key, example) => {
  it("compiles and gives the outputs its prose describes", async () => {
    const { parseErrors, outputs } = await runExecuteScript(createDefaultNodeRegistry(), block(key), example);
    expect(parseErrors).toEqual([]);
    expect(outputs).toEqual(example.expected);
  });
});

/** The text of the `## <heading>` section of a docs page. */
function section(page: string, heading: string): string {
  const text = readFileSync(new URL(`../../../../docs/${page}`, import.meta.url), "utf8");
  const start = text.indexOf(`\n## ${heading}\n`);
  if (start < 0) throw new Error(`docs/${page} has no section ${heading}.`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start, end < 0 ? undefined : end);
}

/** A Markdown table's body rows, as cells (a `\|` in a code span is a pipe, not a cell end). */
function tableRows(text: string): string[][] {
  return text.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| ---")).slice(1)
    .map((line) => line.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|")));
}

const codeSpans = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]!);

describe("the Classes in Code page's statements", () => {
  it("lists in What each parent gives you, for every engine base, the methods the engine gives it", () => {
    const rows = tableRows(section("scripting/code.md", "What each parent gives you"));
    const byName = new Map(ENGINE_CODE_BASE_CLASSES.map((base) => [engineClassDisplayName(base), base]));
    const signature = (member: { name: string; params: ReadonlyArray<{ name: string; type: string }>; returns?: string }) =>
      `${member.name}(${member.params.map((param) => `${param.name}: ${param.type}`).join(", ")})${member.returns ? `: ${member.returns}` : ""}`;
    const listed = new Map<string, { newAsset: string[]; also: string[]; componentEvents: boolean }>();
    for (const [parents, newAsset, also] of rows) {
      const names = parents!.replace(/ and the \[default actors\]\([^)]*\)/, "").split(/, | and /).map((name) => name.trim()).filter(Boolean);
      const bases = names.map((name) => byName.get(name) ?? `unknown Parent ${name}`);
      if (parents!.includes("[default actors]")) bases.push(...ENGINE_CODE_BASE_CLASSES.filter((base) => ENGINE_DEFAULT_ACTOR_CLASS_IDS.includes(base)));
      for (const base of bases) listed.set(base, { newAsset: codeSpans(newAsset!), also: codeSpans(also!), componentEvents: also!.includes("[component events]") });
    }
    const expected = new Map(ENGINE_CODE_BASE_CLASSES.map((base) => {
      const members = codeBaseMembersFor(base).members;
      return [base, {
        newAsset: members.filter((member) => member.template && !member.componentEvent).map(signature),
        also: members.filter((member) => !member.template && !member.componentEvent).map(signature),
        componentEvents: members.some((member) => member.componentEvent),
      }];
    }));
    expect(Object.fromEntries(listed)).toEqual(Object.fromEntries(expected));
  });

  /**
   * Every reason the engine gives for a node having no function, and the words of What is not a function that cover
   * it. A reason no row matches, a row no reason matches and a row whose words the section lacks all fail.
   */
  const NOT_A_FUNCTION: ReadonlyArray<{ reason: RegExp; words: string | null }> = [
    { reason: /^Flow control and events:/, words: "Flow control and events" },
    { reason: /^Flow control: /, words: "**Switch on Tag**" },
    { reason: /^Select: /, words: "the **Select** nodes" },
    { reason: /^An event: a Code class reacts to it with a method/, words: "the class's methods" },
    { reason: /^Variables: /, words: "Variables" },
    { reason: /^Function calls: /, words: "function calls" },
    { reason: /^Only builds or reads an object from its inputs/, words: "**Make** and **Break** of plain values" },
    { reason: /^Make, Break and Set Structure Members: /, words: "**Set Structure Members**" },
    { reason: /^Execute Script: /, words: "**Execute Script**" },
    { reason: /^Configured by node properties/, words: "set up in the node's details" },
    { reason: /^Its field is set up in the node: use Engine\.SaveGame\./, words: "The Save Game field nodes" },
    { reason: /^It answers by the output that runs: use Engine\.SaveGame\.isLoading/, words: "**Is Loading**" },
    { reason: /^Its field is set up in the node: use Engine\.Array\.findArrayItemByField/, words: "**Find Array Item by Field**" },
    { reason: /^Writes a variable passed by reference/, words: "write a variable passed by reference" },
    { reason: /^Several exec outputs/, words: "**Play Slot Animation**" },
    { reason: /^Event Dispatchers: /, words: "Event Dispatcher nodes" },
    { reason: /^Global Events: /, words: "Global Event nodes" },
    { reason: /^An input event: /, words: "the input events" },
    { reason: /^Interface calls: /, words: "**Call Interface**" },
    { reason: /^Get Subsystem: /, words: "**Get** *Subsystem*" },
    { reason: /^Animation Graph scripts only/, words: "Animation Graph nodes" },
    { reason: /^Editor only: /, words: "editor-only nodes" },
    // Entry is offered in no graph, so no reader looks for it.
    { reason: /^A compile root for tools/, words: null },
  ];

  it("covers in What is not a function every reason a node has no function, and no reason the engine no longer gives", () => {
    const text = section("scripting/code.md", "Calling engine functions");
    const reasons = [...new Set(codeNodeApi().excluded.map((entry) => entry.reason))];
    expect(reasons.filter((reason) => !NOT_A_FUNCTION.some((row) => row.reason.test(reason)))
      .map((reason) => `${reason}: add a row to NOT_A_FUNCTION and a sentence to What is not a function.`)).toEqual([]);
    expect(NOT_A_FUNCTION.filter((row) => !reasons.some((reason) => row.reason.test(reason))).map((row) => `${row.reason}: no node has this reason any more.`)).toEqual([]);
    const subsection = text.slice(text.indexOf("### What is not a function"));
    expect(NOT_A_FUNCTION.flatMap((row) => row.words && !subsection.includes(row.words) ? [row.words] : [])).toEqual([]);
  });
});
