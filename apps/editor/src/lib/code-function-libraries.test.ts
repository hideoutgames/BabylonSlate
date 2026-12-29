/**
 * Function Libraries across the boundary: a library's name is a value in Code whose members are its functions in
 * camelCase (`MathLib.echo(4)`), for a graph Function Library and a Code one alike, called as a graph's static Call
 * calls them. Compiled with the real compilers and run headlessly beside a graph making the same static Calls.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createDefaultScene, type GraphClassMemberPin, type SerializedGraph } from "@haptic/core";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { codeNodeApi, codeNodeRegistry } from "./code-api";
import { codeFunctionWorksInEditorTool } from "./editor-tool-nodes";
import { loadCodeTools } from "./code-tools";
import { scriptContextMemberNames } from "./code-completions";
import { codeIdeEngineApiNow } from "./code-ide-engine-api";
import { codeIdeTypesInput, hapticDts, ideTsconfig } from "./code-ide-types";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { codeParentCatalog } from "./code-header";
import { compileGraphDocuments } from "../services/script-compiler";
import { docsCodeBlock } from "../testing/code-docs-examples";

type CodeDoc = { name: string; parent: string; source: string };

const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}.${sourceHandle}-${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });
const EXEC: GraphClassMemberPin[] = [{ name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }];
const ECHO_PINS: GraphClassMemberPin[] = [...EXEC, { name: "Value", typeId: "float", direction: "in" }, { name: "Result", typeId: "float", direction: "out" }];
const PAIR_PINS: GraphClassMemberPin[] = [...EXEC, { name: "Text", typeId: "string", direction: "in" }, { name: "First", typeId: "string", direction: "out" }, { name: "Second", typeId: "int", direction: "out" }];
/** A Pure function whose own graph runs from Input to Output; its Calls have no exec pins. */
const ANSWER_PINS: GraphClassMemberPin[] = [...EXEC, { name: "Value", typeId: "float", direction: "out" }];

/**
 * The graph Function Library MathLib: Echo returns Value; Pair returns Text and 2; Answer (Pure) returns 6 × 7; Slow Echo
 * waits, then returns Value.
 */
const MATH_LIB: SerializedGraph = {
  nodes: [],
  edges: [],
  members: [
    { id: "fn-echo", kind: "function", name: "Echo", pins: ECHO_PINS },
    { id: "fn-pair", kind: "function", name: "Pair", pins: PAIR_PINS },
    { id: "fn-answer", kind: "function", name: "Answer", pure: true, pins: ANSWER_PINS },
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
    "fn-answer": {
      nodes: [
        node("in", "flow.function.input", { __protected: true, pins: ANSWER_PINS }),
        node("mul", "math.mul", { "default:a": 6, "default:b": 7 }),
        node("out", "flow.function.output", { __protected: true, pins: ANSWER_PINS }),
      ],
      edges: [edge("in", "exec", "out", "then"), edge("mul", "out", "out", "Value")],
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
};
const MATH_LIB_HEADER = { path: "assets/MathLib.class.hasset", header: { type: "Class", name: "MathLib", parentClass: "FunctionLibrary", payload: {
  functions: [
    { id: "fn-echo", name: "Echo", pins: ECHO_PINS },
    { id: "fn-pair", name: "Pair", pins: PAIR_PINS },
    { id: "fn-answer", name: "Answer", pure: true, pins: ANSWER_PINS },
    { id: "fn-slow", name: "Slow Echo", async: true, pins: ECHO_PINS },
  ],
} } };

/** The Code Function Library Helpers: its field counts the calls, which every call shares. */
const HELPERS: CodeDoc = { name: "Helpers", parent: "FunctionLibrary", source: `export default class Helpers extends FunctionLibrary {
  calls: number = 0;
  clamp01(x: number): number {
    this.calls += 1;
    return Math.min(1, Math.max(0, x));
  }
  count(): number {
    return this.calls;
  }
}
` };

/** Code calling both libraries. */
const CODE_USER: CodeDoc = { name: "CodeLibUser", parent: "Actor", source: `export default class CodeLibUser extends Actor {
  override async beginPlay() {
    this.log(MathLib.echo(4));
    const pair = MathLib.pair("a");
    this.log(pair.first);
    this.log(pair.second);
    this.log(MathLib.answer());
    this.log(await MathLib.slowEcho(6));
    this.log(Helpers.clamp01(3));
    this.log(Helpers.clamp01(-1));
    this.log(Helpers.count());
  }
}
` };

/** The graph twin of CodeLibUser: static Calls of the same functions with the same inputs, logging the same outputs. */
function graphUser(): SerializedGraph {
  const call = (id: string, classId: string, functionName: string, pins: GraphClassMemberPin[], defaults: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    node(id, "functions.call", { functionName, classId, static: true, implicitSelf: true, pins, ...defaults, ...extra });
  const log = (id: string) => node(id, "debug.log", { category: "Code" });
  const clampPins: GraphClassMemberPin[] = [...EXEC, { name: "X", typeId: "float", direction: "in" }, { name: "Return Value", typeId: "float", direction: "out" }];
  const countPins: GraphClassMemberPin[] = [...EXEC, { name: "Return Value", typeId: "float", direction: "out" }];
  return {
    nodes: [
      node("begin", "flow.event.beginPlay"),
      call("echo", "MathLib", "Echo", ECHO_PINS, { "default:Value": 4 }), log("l1"),
      call("pair", "MathLib", "Pair", PAIR_PINS, { "default:Text": "a" }), log("l2"), log("l3"),
      call("answer", "MathLib", "Answer", ANSWER_PINS, {}, { pure: true }), log("l4"),
      call("slow", "MathLib", "Slow Echo", ECHO_PINS, { "default:Value": 6 }), log("l5"),
      call("c1", "Helpers", "Clamp01", clampPins, { "default:X": 3 }), log("l6"),
      call("c2", "Helpers", "Clamp01", clampPins, { "default:X": -1 }), log("l7"),
      call("count", "Helpers", "Count", countPins), log("l8"),
    ],
    edges: [
      edge("begin", "execOut", "echo", "exec"), edge("echo", "then", "l1", "execIn"), edge("echo", "Result", "l1", "message"),
      edge("l1", "execOut", "pair", "exec"), edge("pair", "then", "l2", "execIn"), edge("pair", "First", "l2", "message"),
      edge("l2", "execOut", "l3", "execIn"), edge("pair", "Second", "l3", "message"),
      edge("l3", "execOut", "l4", "execIn"), edge("answer", "Value", "l4", "message"),
      edge("l4", "execOut", "slow", "exec"), edge("slow", "then", "l5", "execIn"), edge("slow", "Result", "l5", "message"),
      edge("l5", "execOut", "c1", "exec"), edge("c1", "then", "l6", "execIn"), edge("c1", "Return Value", "l6", "message"),
      edge("l6", "execOut", "c2", "exec"), edge("c2", "then", "l7", "execIn"), edge("c2", "Return Value", "l7", "message"),
      edge("l7", "execOut", "count", "exec"), edge("count", "then", "l8", "execIn"), edge("count", "Return Value", "l8", "message"),
    ],
    members: [],
  };
}

const GRAPH_PARENTS: Record<string, string> = { MathLib: "FunctionLibrary", EditorMath: "EditorFunctionLibrary" };

async function compileCode(docs: readonly CodeDoc[], assetOf?: (guid: string) => { type: string } | undefined) {
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  return compileCodeDocumentsWith(tools, docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent, content: { source: doc.source } })), {
    parentOf: (id) => parents.get(id) ?? GRAPH_PARENTS[id] ?? null,
    codeClassIds: new Set(parents.keys()),
    ...(assetOf ? { assetOf } : {}),
    parentCatalog: codeParentCatalog([
      ...docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, header: { type: "Code", name: doc.name, parentClass: doc.parent, payload: { codeClassName: doc.name } } })),
      MATH_LIB_HEADER,
      { path: "assets/EditorMath.class.hasset", header: { type: "Class", name: "EditorMath", parentClass: "EditorFunctionLibrary", payload: { functions: [{ id: "fn-tidy", name: "Tidy", pins: [] }] } } },
    ]),
  });
}

async function session(scripts: ScriptBundleEntry[]) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (c) => commands.push(c), playSceneGuid: "libraries", playScene: createDefaultScene() });
  await runtime.loadScripts(scripts.map((bundle) => bundle.assetGuid.startsWith("assets/") ? { ...bundle, assetGuid: `${bundle.classId}-guid` } : bundle));
  await runtime.realizePlayWorld();
  runtime.start();
  return {
    runtime,
    logs: () => commands.flatMap((c) => c.type === "log" && c.category === "Code" ? [c.message] : []),
    errors: () => commands.flatMap((c) => c.type === "diagnostic" ? [c.message] : []),
  };
}

const settle = async () => { for (let turn = 0; turn < 4; turn++) await new Promise((resolve) => setTimeout(resolve, 0)); };
async function ticks(runtime: RuntimeDriver, count: number) {
  for (let index = 0; index < count; index++) { runtime.tick(); await settle(); }
}

describe("a Function Library as a value in Code", () => {
  it("calls a graph library's functions and a Code library's methods as a graph's static Calls do", async () => {
    const { bundles, diagnostics } = await compileCode([HELPERS, CODE_USER]);
    expect(diagnostics.map((d) => d.message)).toEqual([]);
    const graphs = compileGraphDocuments([
      { path: "assets/MathLib.class.hasset", content: MATH_LIB, parentClassId: "FunctionLibrary" },
      { path: "assets/GraphLibUser.class.hasset", content: graphUser(), parentClassId: "Actor" },
    ], { codeClasses: [{ classId: "Helpers", parentClassId: "FunctionLibrary", asyncFunctions: [] }] });
    const observe = async (caller: string) => {
      const s = await session([...graphs, ...bundles]);
      try {
        s.runtime.spawnScriptedActor({ classId: caller });
        await ticks(s.runtime, 8);
        expect(s.errors()).toEqual([]);
        return s.logs();
      } finally {
        s.runtime.stop();
      }
    };
    // Parameters, one and several outputs, a Pure function, a latent one, and a Code library's shared field.
    const expected = ["4", "a", "2", "42", "6", "1", "0", "2"];
    expect(await observe("GraphLibUser")).toEqual(expected);
    expect(await observe("CodeLibUser")).toEqual(expected);
  });

  it("warns about a function the library does not have, and refuses an Editor Function Library outside editor code", async () => {
    const { diagnostics } = await compileCode([{ name: "Typo", parent: "Actor", source: `export default class Typo extends Actor {
  override beginPlay() {
    this.log(MathLib.ecko(1));
  }
}
` }]);
    expect(diagnostics.map((d) => [d.code, d.severity, d.message])).toEqual([["code.library_function", "warning", "Line 3: MathLib has no function ecko. Call a function it has, or check its spelling."]]);
    const game = await compileCode([{ name: "Game", parent: "Actor", source: "export default class Game extends Actor {\n  override beginPlay() {\n    EditorMath.tidy();\n  }\n}\n" }]);
    expect(game.diagnostics.map((d) => [d.code, d.severity, d.message])).toEqual([
      ["code.editor_library", "error", "Line 3: EditorMath is an Editor Function Library: only Editor Utility Objects and Editor Function Libraries call it."],
    ]);
    const tool = await compileCode([{ name: "Tool", parent: "EditorUtilityObject", source: "export default class Tool extends EditorUtilityObject {\n  override editorBeginPlay() {\n    EditorMath.tidy();\n  }\n}\n" }]);
    expect(tool.diagnostics).toEqual([]);
  });
});

describe("Code warnings about lines that fail", () => {
  // What a game does with each line: the message of what it throws, or what it logs.
  it.each([
    ["this.log(MathLib.ecko(1));", ["code.library_function"], /ecko is not a function/],
    ["new MathLib.ecko();", ["code.library_function"], /ecko is not a constructor/],
    ["this.log(MathLib.ecko.name);", ["code.library_function"], /reading 'name'/],
    ["MathLib.ecko = 1;", ["code.library_function"], /not extensible/],
    ["this.log(MathLib.ecko ? 1 : 2);", ["code.library_member"], "2"],
    ["this.log(typeof MathLib.ecko?.(1));", ["code.library_member"], "undefined"],
    ["this.log(typeof MathLib.ecko?.name);", ["code.library_member"], "undefined"],
    ["this.log((this as any) instanceof Helpers);", ["code.class_instanceof"], /instanceof/],
    ["Engine.Input.bindAction(\"assets/Gone.input.hasset#gone\", {});", ["code.input_missing"], /not an Input Action of this game/],
    ["Engine.Input.bindAxis(\"assets/MathLib.class.hasset#lib\", {});", ["code.input_kind"], /not an Input Axis of this game/],
    ["this.log(typeof Engine.Assets.loadAsset(\"assets/Gone.texture.hasset#gone\"));", ["code.asset_missing"], /Gone/],
  ] as const)("%s", async (line, codes, outcome) => {
    const { bundles, diagnostics } = await compileCode([{ name: "Lines", parent: "Actor", source: `export default class Lines extends Actor {
  override beginPlay() {
    ${line}
  }
}
` }, { name: "Helpers", parent: "Actor", source: "export default class Helpers extends Actor {}\n" }], (guid) => (guid === "lib" ? { type: "Class" } : undefined));
    expect(diagnostics.map((d) => [d.code, d.severity])).toEqual(codes.map((code) => [code, "warning"]));
    const graphs = compileGraphDocuments([{ path: "assets/MathLib.class.hasset", content: MATH_LIB, parentClassId: "FunctionLibrary" }], {});
    const s = await session([...graphs, ...bundles]);
    try {
      s.runtime.spawnScriptedActor({ classId: "Lines" });
      await ticks(s.runtime, 2);
      if (typeof outcome === "string") expect([s.logs(), s.errors()]).toEqual([[outcome], []]);
      else expect([s.logs(), s.errors()]).toEqual([[], [expect.stringMatching(outcome)]]);
    } finally {
      s.runtime.stop();
    }
  });
});

describe("engine functions in a Code editor tool", () => {
  it("warns at a call of one that needs a running game, and at no other", async () => {
    const source = (parent: string, method: string) => `export default class Tool extends ${parent} {
  override async ${method}() {
    Engine.Input.setInputMode("UI");
    await Engine.Timers.delay(1);
    this.log(Engine.Time.getDeltaSeconds());
    this.log(Engine.Project.getProjectName());
    await Engine.Assets.loadAsset("assets/Icon");
  }
}
`;
    const warnings = async (parent: string, method: string) => (await compileCode([{ name: "Tool", parent, source: source(parent, method) }])).diagnostics
      .filter((d) => d.code === "code.engine_needs_game").map((d) => [d.severity, d.message]);
    expect(await warnings("EditorUtilityObject", "editorStartup")).toEqual([
      ["warning", "Line 3: Engine.Input.setInputMode needs a running game, which an editor tool does not have: it does nothing or fails here. Remove the call."],
      ["warning", "Line 5: Engine.Time.getDeltaSeconds needs a running game, which an editor tool does not have: it does nothing or fails here. Remove the call."],
    ]);
    expect(await warnings("Actor", "beginPlay")).toEqual([]);
  });

  it("decides every engine function by its node or its own code", () => {
    const works = (key: string) => codeFunctionWorksInEditorTool(codeNodeApi().functions.find((fn) => `${fn.namespace}.${fn.name}` === key)!, codeNodeRegistry());
    expect(["Interfaces.call", "SaveGame.getSaveField", "GlobalEvents.bind", "Assets.loadAssetAsync", "Assets.loadAsset", "Random.shuffleArray"].map((key) => [key, works(key)])).toEqual([
      ["Interfaces.call", false], ["SaveGame.getSaveField", false], ["GlobalEvents.bind", false], ["Assets.loadAssetAsync", false],
      // It reads the Asset Registry, and loads nothing.
      ["Assets.loadAsset", true], ["Random.shuffleArray", true],
    ]);
  });
});

describe("Function Libraries in Code's IDE types", () => {
  it("declares each library as a value with its typed functions", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "haptic-libraries-"));
    mkdirSync(path.join(dir, "assets"));
    const docs = [HELPERS, CODE_USER];
    const assets = [...docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, header: { type: "Code", name: doc.name, parentClass: doc.parent } })), MATH_LIB_HEADER];
    writeFileSync(path.join(dir, "haptic.d.ts"), hapticDts(codeIdeTypesInput(assets, scriptContextMemberNames(), undefined, codeIdeEngineApiNow())));
    const check = (user: string) => {
      for (const doc of docs) writeFileSync(path.join(dir, "assets", `${doc.name}.ts`), doc.name === CODE_USER.name ? user : doc.source);
      const { options } = ts.convertCompilerOptionsFromJson((JSON.parse(ideTsconfig()) as { compilerOptions: unknown }).compilerOptions, dir);
      const program = ts.createProgram([path.join(dir, "haptic.d.ts"), ...docs.map((doc) => path.join(dir, "assets", `${doc.name}.ts`))], options);
      return ts.getPreEmitDiagnostics(program).map((entry) => ts.flattenDiagnosticMessageText(entry.messageText, "\n"));
    };
    expect(check(CODE_USER.source)).toEqual([]);
    expect(check(CODE_USER.source.replace("MathLib.echo(4)", "MathLib.echo(\"4\")").replace("Helpers.count()", "Helpers.total()"))).toEqual([
      "Argument of type 'string' is not assignable to parameter of type 'number'.",
      "Property 'total' does not exist on type 'Helpers'.",
    ]);
  }, 60_000);
});

describe("the Function Libraries example in Classes in Code", () => {
  it("compiles and runs as the page says", async () => {
    const example = docsCodeBlock("scripting/code.md › Function Libraries › 1");
    const { bundles, diagnostics } = await compileCode([HELPERS, { name: "Scorer", parent: "Actor", source: example }]);
    expect(diagnostics.map((d) => d.message)).toEqual([]);
    const graphs = compileGraphDocuments([{ path: "assets/MathLib.class.hasset", content: MATH_LIB, parentClassId: "FunctionLibrary" }]);
    const s = await session([...graphs, ...bundles]);
    try {
      s.runtime.spawnScriptedActor({ classId: "Scorer" });
      await ticks(s.runtime, 8);
      expect(s.logs()).toEqual(["4", "2", "6", "1"]);
      expect(s.errors()).toEqual([]);
    } finally {
      s.runtime.stop();
    }
  });
});
