/**
 * Game and Scene Subsystems from Code: `Engine.Subsystems.get(<class>)` gives what a graph's Get <Subsystem> gives,
 * typed as the class passed, and the subsystem's own methods, functions and fields are reachable on it. Compiled with
 * the real compilers and run headlessly beside a graph doing the same with Get <Subsystem>.
 */
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createDefaultScene, type GraphClassMemberPin, type SerializedGraph } from "@haptic/core";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { loadCodeTools } from "./code-tools";
import { scriptContextMemberNames } from "./code-completions";
import { codeIdeEngineApiNow } from "./code-ide-engine-api";
import { codeIdeTypesInput, hapticDts, ideTsconfig } from "./code-ide-types";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { compileGraphDocument } from "../services/script-compiler";

type CodeDoc = { name: string; parent: string; source: string };

const GRAPH_CLASSES: Record<string, string> = { GraphScore: "GameSubsystem", Plain: "Actor" };

async function compileCode(docs: readonly CodeDoc[]) {
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  return compileCodeDocumentsWith(tools, docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent, content: { source: doc.source } })), {
    parentOf: (id) => parents.get(id) ?? GRAPH_CLASSES[id] ?? null,
    codeClassIds: new Set(parents.keys()),
    parentCatalog: {
      codeClasses: new Map(docs.map((doc) => [doc.name, [{ classId: doc.name, path: `assets/${doc.name}.code.hasset` }]])),
      graphClasses: new Set(Object.keys(GRAPH_CLASSES)),
    },
  });
}

const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}.${sourceHandle}-${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });
const EXEC: GraphClassMemberPin[] = [{ name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }];
const ADD_PINS: GraphClassMemberPin[] = [...EXEC, { name: "Amount", typeId: "float", direction: "in" }, { name: "Total", typeId: "float", direction: "out" }];

/** The graph Game Subsystem GraphScore: variable Score; Add Score sets it to Amount and returns it as Total. */
const GRAPH_SCORE: SerializedGraph = {
  nodes: [],
  edges: [],
  members: [
    { id: "v-score", kind: "variable", name: "Score", typeId: "float", defaultValue: 0 },
    { id: "fn-add", kind: "function", name: "Add Score", pins: ADD_PINS },
  ],
  functionGraphs: {
    "fn-add": {
      nodes: [
        node("in", "flow.function.input", { __protected: true, pins: ADD_PINS }),
        node("set", "variables.set", { variableName: "Score", typeId: "float", implicitSelf: true }),
        node("out", "flow.function.output", { __protected: true, pins: ADD_PINS }),
      ],
      edges: [edge("in", "exec", "set", "execIn"), edge("in", "Amount", "set", "value"), edge("set", "execOut", "out", "then"), edge("in", "Amount", "out", "Total")],
    },
  },
};

/** The Code twins: a Game Subsystem and a Scene Subsystem. */
const SCORE_SUBSYSTEM: CodeDoc = { name: "ScoreSubsystem", parent: "GameSubsystem", source: `export default class ScoreSubsystem extends GameSubsystem {
  score: number = 0;
  addScore(amount: number): number {
    this.score = amount;
    return this.score;
  }
}
` };
const SCENE_COUNTER: CodeDoc = { name: "SceneCounter", parent: "SceneSubsystem", source: `export default class SceneCounter extends SceneSubsystem {
  count: number = 3;
  bump(): number {
    this.count += 1;
    return this.count;
  }
}
` };

/** Code reaching each subsystem: its method's result, then its field (or variable). */
const CODE_USER: CodeDoc = { name: "CodeUser", parent: "Actor", source: `export default class CodeUser extends Actor {
  override beginPlay() {
    const code = Engine.Subsystems.get(ScoreSubsystem);
    this.log(code?.addScore(5));
    this.log(code?.score);
    const graph = Engine.Subsystems.get(GraphScore);
    this.log(graph?.addScore(2));
    this.log(graph?.score);
    const scene = Engine.Subsystems.get(SceneCounter);
    this.log(scene?.bump());
    this.log(scene?.count);
    this.log("same", code === Engine.Subsystems.get(ScoreSubsystem), Engine.Subsystems.get(Plain));
  }
}
` };

/** The graph twin of CodeUser: Get <Subsystem>, Call its function and Get its variable, for each. */
function graphUser(): SerializedGraph {
  const get = (id: string, classId: string) => node(id, "subsystem.get", { classId });
  const log = (id: string) => node(id, "debug.log", { category: "Code" });
  const call = (id: string, classId: string, functionName: string, input: string, output: string, value: number) => node(id, "functions.call", {
    functionName, classId, pins: [...EXEC, { name: input, typeId: "float", direction: "in" }, { name: output, typeId: "float", direction: "out" }],
    [`default:${input}`]: value,
  });
  const read = (id: string, classId: string, variableName: string) => node(id, "variables.get", { variableName, typeId: "float", classId });
  const bumpPins: GraphClassMemberPin[] = [...EXEC, { name: "Return Value", typeId: "float", direction: "out" }];
  return {
    nodes: [
      node("begin", "flow.event.beginPlay"),
      get("g-code", "ScoreSubsystem"), call("add-code", "ScoreSubsystem", "Add Score", "Amount", "Return Value", 5), log("l1"), read("r-code", "ScoreSubsystem", "Score"), log("l2"),
      get("g-graph", "GraphScore"), call("add-graph", "GraphScore", "Add Score", "Amount", "Total", 2), log("l3"), read("r-graph", "GraphScore", "Score"), log("l4"),
      get("g-scene", "SceneCounter"), node("bump", "functions.call", { functionName: "Bump", classId: "SceneCounter", pins: bumpPins }), log("l5"), read("r-scene", "SceneCounter", "Count"), log("l6"),
    ],
    edges: [
      edge("begin", "execOut", "add-code", "exec"), edge("g-code", "subsystem", "add-code", "target"),
      edge("add-code", "then", "l1", "execIn"), edge("add-code", "Return Value", "l1", "message"),
      edge("l1", "execOut", "l2", "execIn"), edge("g-code", "subsystem", "r-code", "target"), edge("r-code", "value", "l2", "message"),
      edge("l2", "execOut", "add-graph", "exec"), edge("g-graph", "subsystem", "add-graph", "target"),
      edge("add-graph", "then", "l3", "execIn"), edge("add-graph", "Total", "l3", "message"),
      edge("l3", "execOut", "l4", "execIn"), edge("g-graph", "subsystem", "r-graph", "target"), edge("r-graph", "value", "l4", "message"),
      edge("l4", "execOut", "bump", "exec"), edge("g-scene", "subsystem", "bump", "target"),
      edge("bump", "then", "l5", "execIn"), edge("bump", "Return Value", "l5", "message"),
      edge("l5", "execOut", "l6", "execIn"), edge("g-scene", "subsystem", "r-scene", "target"), edge("r-scene", "value", "l6", "message"),
    ],
    members: [],
  };
}

async function session(scripts: ScriptBundleEntry[]) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (c) => commands.push(c), playSceneGuid: "subsystems", playScene: createDefaultScene() });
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

const graphScore = () => compileGraphDocument(GRAPH_SCORE, { path: "assets/GraphScore.class.hasset", parentClassId: "GameSubsystem" })!;
const plain = () => compileGraphDocument({ nodes: [node("begin", "flow.event.beginPlay")], edges: [], members: [] }, { path: "assets/Plain.class.hasset", parentClassId: "Actor" })!;

describe("Engine.Subsystems.get", () => {
  it("gives a Code and a graph Game Subsystem and a Scene Subsystem, whose members Code reaches as a graph's Get and Call do", async () => {
    const { bundles, diagnostics } = await compileCode([SCORE_SUBSYSTEM, SCENE_COUNTER, CODE_USER]);
    expect(diagnostics.filter((d) => d.severity === "error").map((d) => d.message)).toEqual([]);
    const user = compileGraphDocument(graphUser(), { path: "assets/GraphUser.class.hasset", parentClassId: "Actor" })!;
    const observe = async (caller: string) => {
      const s = await session([graphScore(), plain(), user, ...bundles]);
      try {
        s.runtime.spawnScriptedActor({ classId: caller });
        await ticks(s.runtime, 2);
        expect(s.errors()).toEqual([]);
        return s.logs();
      } finally {
        s.runtime.stop();
      }
    };
    expect(await observe("GraphUser")).toEqual(["5", "5", "2", "2", "4", "4"]);
    // A class that is no subsystem gives null, as Get <Subsystem> does.
    expect(await observe("CodeUser")).toEqual(["5", "5", "2", "2", "4", "4", "same true null"]);
  });

  it("gives null for a class that is no subsystem, a subsystem class with no live subsystem and no class, as the node", async () => {
    const { bundles } = await compileCode([{ name: "Asker", parent: "Actor", source: `export default class Asker extends Actor {
  override beginPlay() {
    this.log(Engine.Subsystems.get(Plain), Engine.Subsystems.get(GraphScore), Engine.Subsystems.get(""));
  }
}
` }]);
    // GraphScore is not loaded in this session, so no subsystem of it lives.
    const s = await session([plain(), ...bundles]);
    try {
      const world = s.runtime.getWorld();
      s.runtime.spawnScriptedActor({ classId: "Asker" });
      await ticks(s.runtime, 2);
      expect(s.logs()).toEqual(["null null null"]);
      expect(world.findSubsystems("Plain")).toEqual([]);
    } finally {
      s.runtime.stop();
    }
  });
});

describe("Engine.Subsystems.get in Code's IDE types", () => {
  it("is typed as the class passed, so its members type-check", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "haptic-subsystems-"));
    mkdirSync(path.join(dir, "assets"));
    const docs = [SCORE_SUBSYSTEM, SCENE_COUNTER, CODE_USER];
    const assets = [
      ...docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, header: { type: "Code", name: doc.name, parentClass: doc.parent } })),
      { path: "assets/GraphScore.class.hasset", header: { type: "Class", name: "GraphScore", parentClass: "GameSubsystem", payload: {
        functions: [{ id: "fn-add", name: "Add Score", pins: ADD_PINS }], variables: [{ id: "v-score", name: "Score", typeId: "float" }],
      } } },
      { path: "assets/Plain.class.hasset", header: { type: "Class", name: "Plain", parentClass: "Actor", payload: {} } },
    ];
    writeFileSync(path.join(dir, "haptic.d.ts"), hapticDts(codeIdeTypesInput(assets, scriptContextMemberNames(), undefined, codeIdeEngineApiNow())));
    const check = (user: string) => {
      for (const doc of docs) writeFileSync(path.join(dir, "assets", `${doc.name}.ts`), doc.name === "CodeUser" ? user : doc.source);
      const { options } = ts.convertCompilerOptionsFromJson((JSON.parse(ideTsconfig()) as { compilerOptions: unknown }).compilerOptions, dir);
      const program = ts.createProgram([path.join(dir, "haptic.d.ts"), ...docs.map((doc) => path.join(dir, "assets", `${doc.name}.ts`))], options);
      return ts.getPreEmitDiagnostics(program).map((entry) => ts.flattenDiagnosticMessageText(entry.messageText, "\n"));
    };
    expect(check(CODE_USER.source)).toEqual([]);
    // The Game Instance is typed as the project's class named at the call.
    expect(check(CODE_USER.source.replace("const code = Engine.Subsystems.get(ScoreSubsystem);", "const code = Engine.GameInstance.getGameInstance<ScoreSubsystem>();"))).toEqual([]);
    expect(check(CODE_USER.source.replace("code?.addScore(5)", "code?.addPoints(5)").replace("graph?.score", "graph?.points"))).toEqual([
      "Property 'addPoints' does not exist on type 'ScoreSubsystem'.",
      "Property 'points' does not exist on type 'GraphScore'.",
    ]);
  }, 60_000);
});

/** The `ts` code blocks of the `## <heading>` section of Classes in Code. */
function pageExamples(heading: string): string[] {
  const page = readFileSync(new URL("../../../../docs/scripting/code.md", import.meta.url), "utf8");
  const start = page.indexOf(`\n## ${heading}\n`);
  const end = page.indexOf("\n## ", start + 1);
  return [...page.slice(start, end).matchAll(/```ts\n([\s\S]*?)```/g)].map((match) => match[1]!);
}

describe("the Subsystems example in Classes in Code", () => {
  it("compiles and runs as the page says", async () => {
    const [example] = pageExamples("Subsystems");
    const { bundles, diagnostics } = await compileCode([SCORE_SUBSYSTEM, { name: "Scorer", parent: "Actor", source: `export default class Scorer extends Actor {\n${example!}}\n` }]);
    expect(diagnostics.map((d) => d.message)).toEqual([]);
    const s = await session(bundles);
    try {
      s.runtime.spawnScriptedActor({ classId: "Scorer" });
      await ticks(s.runtime, 2);
      expect(s.logs()).toEqual(["5"]);
      expect(s.errors()).toEqual([]);
    } finally {
      s.runtime.stop();
    }
  });
});
