import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer } from "@haptic/core";
import { ClassRegistry, ENGINE_CODE_BASE_CLASSES, ENGINE_DEFAULT_ACTOR_CLASSES, EngineObject } from "@haptic/object-model";
import { createInProcessRuntime, ScriptHost, type ScriptHostServices } from "@haptic/runtime";
import { codeTemplateMembers, codeTemplateSource } from "../lib/code-template";
import { loadCodeTools } from "../lib/code-tools";
import { createEditorUtilityObjects, EDITOR_UTILITY_EVENTS, fireEditorUtilityEvent } from "../lib/editor-utility-scripts";
import { compileCodeDocumentsWith } from "./code-compiler";

/**
 * Every engine base New Asset offers a Code asset: its template compiles, and each generated member runs through
 * the path the engine calls that member by, with the arguments the engine passes, its result reaching the engine.
 */

async function compileMade(parent: string, extra: Array<{ name: string; parent: string; source: string }> = []) {
  // The template, with a log of each member's name and arguments after its super call.
  const source = codeTemplateSource("Made", parent).replace(/^( +)(return )?super\.(\w+)\(([^)]*)\);\n/gm, (_line, indent: string, ret: string | undefined, method: string, args: string) =>
    `${indent}this.log(${[JSON.stringify(method), ...(args ? args.split(", ") : [])].join(", ")});\n${indent}${ret ?? ""}super.${method}(${args});\n`);
  const docs = [{ name: "Made", parent, source }, ...extra];
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  const result = compileCodeDocumentsWith(tools, docs.map((doc) => ({
    path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent,
    content: { source: doc.source },
  })), { parentOf: (id) => parents.get(id) ?? null, codeClassIds: new Set(parents.keys()) });
  return { ...result, source };
}

function codeLogs(commands: readonly CommandMessage[]): string[] {
  return commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []);
}

/** A bare script host, as the engine's systems and the editor's utility host call classes on. */
async function hostWith(bundles: ScriptBundleEntry[]) {
  const logs: string[] = [];
  const errors: unknown[] = [];
  const services: ScriptHostServices = {
    log: (_severity, category, message) => { if (category === "Code") logs.push(message); },
    print: () => {}, destroyActor: () => {}, executeConsoleCommand: () => ({ success: true, output: "" }),
    delay: async () => {}, reportError: (error) => { errors.push(error); },
  };
  const host = new ScriptHost(services);
  await host.replaceScripts(bundles);
  return { host, logs, errors };
}

/** Plays a scene with the compiled classes and runs `drive` before stopping; returns the Code logs. */
async function play(bundles: ScriptBundleEntry[], options: {
  parent: string;
  drive?: (runtime: Awaited<ReturnType<typeof createInProcessRuntime>>) => void;
}): Promise<string[]> {
  const commands: CommandMessage[] = [];
  const base = options.parent;
  // A component on an actor of the scene; a Scene Layer Actor in a Scene Layer, as the editor places them.
  const actors = base === "ActorComponent" ? [createActor("holder", "Holder", { components: [{ id: "made", classId: "Made", properties: {} }] })] : [];
  const inLayer = base.startsWith("SceneLayerActor");
  const scene = { ...createDefaultScene(), actors };
  if (inLayer) scene.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
    playSceneGuid: "code-scene", playScene: scene,
    ...(inLayer ? { sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors: [createActor("made", "Made", { classId: "Made" })] } } } : {}),
    ...(base === "GameInstance" ? { gameInstanceClass: "Made" } : {}),
  });
  await runtime.loadScripts(bundles);
  await runtime.realizePlayWorld();
  runtime.start();
  try {
    options.drive?.(runtime);
  } finally {
    runtime.stop();
  }
  return codeLogs(commands);
}

/** Spawns, ticks and destroys `Made` (or what holds it), so Begin Play, Tick and Destroyed each run. */
function lifecycle(runtime: Awaited<ReturnType<typeof createInProcessRuntime>>, spawn: boolean): void {
  const spawned = spawn ? runtime.spawnScriptedActor({ classId: "Made" }) : null;
  runtime.tick();
  const holder = spawned ?? runtime.getWorld().getActors().find((actor) => actor.classId === "Made" || actor.components.some((component) => component.classId === "Made"));
  if (holder) runtime.getWorld().destroyActor(holder.guid);
  runtime.tick();
}

const ACTOR_LIFECYCLE = ["beginPlay", "tick 0.0166667", "destroyed"];
const INIT_TICK_END = ["init", "tick 0.0166667", "end"];

type Run = (compiled: Awaited<ReturnType<typeof compileMade>>) => Promise<{ logs: string[]; results?: unknown[] }>;

const runs: Record<string, { methods: string[]; run: Run; expected: string[]; results?: unknown[] }> = {
  Object: {
    methods: ["init"],
    run: async () => {
      const { bundles } = await compileMade("Object", [{ name: "Maker", parent: "Actor", source: `export default class Maker extends Actor {
  override beginPlay() { this.ctx.createObject("Made"); }
}` }]);
      return { logs: await play(bundles, { parent: "Object", drive: (runtime) => { runtime.spawnScriptedActor({ classId: "Maker" }); runtime.tick(); } }) };
    },
    expected: ["init"],
  },
  // Every world default actor class (Light Actor, …) is an Actor base like RenderTargetCapture.
  ...Object.fromEntries(["Actor", ...ENGINE_DEFAULT_ACTOR_CLASSES.filter((entry) => entry.parent === "Actor").map((entry) => entry.classId)].map((base) => [base, {
    methods: ["beginPlay", "tick", "destroyed"],
    run: async ({ bundles }: { bundles: ScriptBundleEntry[] }) => ({ logs: await play(bundles, { parent: base, drive: (runtime) => lifecycle(runtime, true) }) }),
    expected: ACTOR_LIFECYCLE,
  }])),
  ...Object.fromEntries(["SceneLayerActor", "SceneLayerActorSwitcher", "ActorComponent"].map((base) => [base, {
    methods: ["beginPlay", "tick", "destroyed"],
    run: async ({ bundles }: { bundles: ScriptBundleEntry[] }) => ({ logs: await play(bundles, { parent: base, drive: (runtime) => lifecycle(runtime, false) }) }),
    expected: ACTOR_LIFECYCLE,
  }])),
  ...Object.fromEntries(["GameInstance", "GameSubsystem", "SceneSubsystem"].map((base) => [base, {
    methods: ["init", "tick", "end"],
    run: async ({ bundles }: { bundles: ScriptBundleEntry[] }) => ({ logs: await play(bundles, { parent: base, drive: (runtime) => runtime.tick() }) }),
    expected: INIT_TICK_END,
  }])),
  ...Object.fromEntries(["FunctionLibrary", "EditorFunctionLibrary", "BTComposite"].map((base) => [base, {
    // No engine call: the class is data (a composite) or only what its own functions are.
    methods: [],
    run: async ({ bundles }: { bundles: ScriptBundleEntry[] }) => ({ logs: [], results: [bundles.length] }),
    expected: [],
    results: [1],
  }])),
  DebugCommand: {
    methods: ["run"],
    run: async ({ bundles }) => {
      const outputs: unknown[] = [];
      const logs = await play(bundles, {
        // The compiled entry carries its console command, as a graph Debug Command's does.
        parent: "DebugCommand",
        drive: (runtime) => { outputs.push(runtime.executeConsoleCommand("made")); },
      });
      return { logs, results: outputs };
    },
    expected: ["run"],
    results: [{ success: true, output: "" }],
  },
  EditorUtilityObject: {
    methods: ["editorBeginPlay", "editorStartup", "sceneOpen", "sceneSaved", "editorShutdown"],
    run: async ({ bundles }) => {
      const { host, logs } = await hostWith(bundles);
      // As the editor's utility host runs them: on one object of the registered class.
      const objects = createEditorUtilityObjects(new ClassRegistry(), bundles, ["Made"]);
      for (const event of EDITOR_UTILITY_EVENTS_IN_ORDER) fireEditorUtilityEvent(host, objects, event);
      return { logs };
    },
    expected: ["editorBeginPlay", "editorStartup", "sceneOpen", "sceneSaved", "editorShutdown"],
  },
  BTTask: {
    methods: ["activate", "tick", "abort"],
    run: async ({ bundles }) => {
      const { host, logs } = await hostWith(bundles);
      const actor = new EngineObject({ classId: "Actor", guid: "ai" });
      const finished: string[] = [];
      const extras = { btFinish: (result: string) => { finished.push(result); }, btEvaluate: () => {}, getBlackboard: () => undefined, setBlackboard: () => {} };
      for (const event of ["onActivate", "onBtTick", "onAbort"]) host.invokeBtEvent("Made", event, actor as never, 0.25, extras as never);
      // The parent's status is "running", so nothing finishes the task.
      return { logs, results: finished };
    },
    expected: ["activate", "tick 0.25", "abort"],
    results: [],
  },
  BTDecorator: {
    methods: ["evaluate"],
    run: async ({ bundles }) => {
      const { host, logs } = await hostWith(bundles);
      const conditions: boolean[] = [];
      const extras = { btFinish: () => {}, btEvaluate: (value: boolean) => { conditions.push(value); }, getBlackboard: () => undefined, setBlackboard: () => {} };
      host.invokeBtEvent("Made", "onEvaluate", new EngineObject({ classId: "Actor", guid: "ai" }) as never, 0, extras as never);
      return { logs, results: conditions };
    },
    expected: ["evaluate"],
    results: [true],
  },
  BTService: {
    methods: ["tick"],
    run: async ({ bundles }) => {
      const { host, logs } = await hostWith(bundles);
      const extras = { btFinish: () => {}, btEvaluate: () => {}, getBlackboard: () => undefined, setBlackboard: () => {} };
      host.invokeBtEvent("Made", "onBtTick", new EngineObject({ classId: "Actor", guid: "ai" }) as never, 0.5, extras as never);
      return { logs };
    },
    expected: ["tick 0.5"],
  },
  RichText2DAppearMode: {
    methods: ["letterAppear"],
    run: async ({ bundles }) => {
      const { host, logs } = await hostWith(bundles);
      host.invokeEvent("Made", "onLetterAppear", new EngineObject({ classId: "Made", guid: "mode" }), { letter: "L", alpha: 0.5 });
      return { logs };
    },
    expected: ["letterAppear L 0.5"],
  },
  RichText2DLetterEffect: {
    methods: ["updateLetters", "getKeys"],
    run: async ({ bundles }) => {
      const { host, logs } = await hostWith(bundles);
      const self = new EngineObject({ classId: "Made", guid: "effect" });
      host.invokeEvent("Made", "onUpdateLetters", self, { letters: ["a", "b"], deltaSeconds: 0.1, strength: 2 });
      return { logs, results: [host.invokeEngineFunction(self, "Get_Keys", {})] };
    },
    expected: ["updateLetters [a, b] 0.1 2", "getKeys"],
    results: [{ Keys: [] }],
  },
  RichText2DDecorator: {
    methods: ["getTag", "decorate"],
    run: async ({ bundles }) => {
      const { host, logs } = await hostWith(bundles);
      const self = new EngineObject({ classId: "Made", guid: "decorator" });
      const tag = host.invokeEngineFunction(self, "Get_Tag", {});
      const markup = host.invokeEngineFunction(self, "Decorate", { Value: "sword", Content: "Blade", Component: null });
      return { logs, results: [tag, markup] };
    },
    expected: ["getTag", "decorate sword Blade null"],
    results: [{ Tag: "" }, { Markup: null }],
  },
  CustomEasingCurve: {
    methods: ["evaluate"],
    run: async ({ bundles }) => {
      const { host, logs } = await hostWith(bundles);
      return { logs, results: [host.invokeEngineFunction(new EngineObject({ classId: "Made", guid: "curve" }), "Evaluate", { Alpha: 0.25 })] };
    },
    expected: ["evaluate 0.25"],
    results: [{ Value: 0.25 }],
  },
};

const EDITOR_UTILITY_EVENTS_IN_ORDER = Object.values(EDITOR_UTILITY_EVENTS);

describe("every Parent New Asset offers a Code asset", () => {
  it("is every engine base a Code asset can extend", () => {
    expect(Object.keys(runs).sort()).toEqual([...ENGINE_CODE_BASE_CLASSES].sort());
  });

  it.each(Object.entries(runs))("makes a %s template whose members the engine calls", async (base, spec) => {
    expect(codeTemplateMembers(base).map((member) => member.name)).toEqual(spec.methods);
    const compiled = await compileMade(base);
    expect(compiled.diagnostics).toEqual([]);
    const { logs, results } = await spec.run(compiled);
    expect(logs).toEqual(spec.expected);
    if (spec.results) expect(results).toEqual(spec.results);
  });
});

describe("an Editor Utility Object with a Code parent", () => {
  it("starts once, as the listed class: its unlisted Code parent runs only through super", async () => {
    const docs = [
      { name: "ToolBase", parent: "EditorUtilityObject", source: `export default class ToolBase extends EditorUtilityObject {
  override editorStartup() { this.log("base startup on", this.self?.classId); }
  override editorShutdown() { this.log("base shutdown"); }
}` },
      { name: "Tool", parent: "ToolBase", source: `export default class Tool extends ToolBase {
  override editorStartup() { super.editorStartup(); this.log("tool startup"); }
}` },
    ];
    const tools = await loadCodeTools();
    const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
    const { bundles, diagnostics } = compileCodeDocumentsWith(tools, docs.map((doc) => ({
      path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent, content: { source: doc.source },
    })), { parentOf: (id) => parents.get(id) ?? null, codeClassIds: new Set(parents.keys()) });
    expect(diagnostics).toEqual([]);
    // As the editor's utility host loads them: the listed class and its Code parent, one class registry for both.
    const classes = new ClassRegistry();
    const logs: string[] = [];
    const host = new ScriptHost({
      classRegistry: classes,
      log: (_severity, category, message) => { if (category === "Code") logs.push(message); },
      print: () => {}, destroyActor: () => {}, executeConsoleCommand: () => ({ success: true, output: "" }),
      delay: async () => {}, reportError: (error) => { logs.push(`error ${String(error)}`); },
    });
    await host.replaceScripts(bundles);
    const objects = createEditorUtilityObjects(classes, bundles, ["Tool"]);
    for (const event of EDITOR_UTILITY_EVENTS_IN_ORDER) fireEditorUtilityEvent(host, objects, event);
    expect(logs).toEqual(["base startup on Tool", "tool startup", "base shutdown"]);
  });
});
