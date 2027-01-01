import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, createText3DComponent } from "@haptic/core";
import { CODE_API_OUTSIDE_CALL, createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { CODE_API_MEMBER_COLLISIONS } from "./code-api-member-collisions";
import { ENGINE_BASE_CLASSES } from "@haptic/object-model";
import { codeApiMembers, codeApiMembersOf, uncommittedMemberCollisions } from "./code-api-members";
import { codeCompletionSource } from "./code-completions";
import { loadCodeTools } from "./code-tools";
import { compileCodeDocumentsWith, type CodeCompileOptions } from "../services/code-compiler";
import { trustGateFindings } from "../services/trust-gate";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";

type Doc = { name: string; parent: string; source: string };

async function compile(docs: readonly Doc[], options: Partial<CodeCompileOptions> = {}) {
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  return compileCodeDocumentsWith(tools, docs.map((doc) => ({
    path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent,
    content: { source: doc.source, tickEnabled: true, tickInterval: 0, defaults: {} },
  })), { parentOf: (id) => parents.get(id) ?? null, codeClassIds: new Set(parents.keys()), ...options });
}

async function session(scripts: ScriptBundleEntry[], options: Partial<Parameters<typeof createInProcessRuntime>[0]> = {}) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
    playSceneGuid: "scene", playScene: createDefaultScene(), ...options,
  });
  await runtime.loadScripts(scripts.map((script) => ({ ...script, assetGuid: script.assetGuid.replace(/\W/g, "-") })));
  await runtime.realizePlayWorld();
  runtime.start();
  return {
    runtime,
    logs: () => commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []),
    errors: () => commands.flatMap((command) => command.type === "diagnostic" ? [command] : []),
  };
}

const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };

async function ticks(runtime: RuntimeDriver, count: number) {
  for (let index = 0; index < count; index++) {
    runtime.tick();
    await settle();
  }
}

/**
 * A parity row: what `this.<member>(…)` gives, and what the `Engine.*` function gives with the object passed
 * explicitly, each after the same setup, logged as JSON so the two lines must be equal.
 */
const pair = (member: string, engine: string) =>
  `    this.log(JSON.stringify([${JSON.stringify(member)}, ${member}]), JSON.stringify([${JSON.stringify(member)}, ${engine}]));`;

/** Each logged pair as [member result, engine result]. */
function pairs(logs: readonly string[]): Array<[string, string]> {
  return logs.flatMap((line) => {
    const match = /^(\[.*\]) (\[.*\])$/.exec(line);
    return match ? [[match[1]!, match[2]!] as [string, string]] : [];
  });
}

describe("engine members on this", () => {
  it("are the Engine function with this object as its target, on an Actor, an Actor Component and a Game Instance", async () => {
    const actorSource = `export default class Mover extends Actor {
  override beginPlay() {
    this.setActorLocation({ x: 1, y: 2, z: 3 });
${pair("this.getActorLocation()", "Engine.Transform.getActorLocation(this.self)")}
    this.addActorWorldOffset({ x: 1, y: 0, z: 0 });
${pair("this.getActorLocation()", "Engine.Transform.getActorLocation(this.self)")}
    this.addActorLocalRotation({ pitch: 0, yaw: 30, roll: 0 });
${pair("this.getActorRotation().yaw.toFixed(3)", "Engine.Transform.getActorRotation(this.self).yaw.toFixed(3)")}
${pair("this.getActorForwardVector().x.toFixed(3)", "Engine.Transform.getActorForwardVector(this.self).x.toFixed(3)")}
${pair("this.getActorScale()", "Engine.Transform.getActorScale(this.self)")}
${pair("this.getActorName()", "Engine.Actor.getActorName(this.self)")}
${pair("this.getDistanceTo(this.self)", "Engine.Actor.getDistanceTo(this.self, this.self)")}
    this.setActorHiddenInGame(true);
${pair("this.isActorHiddenInGame()", "Engine.Actor.isActorHiddenInGame(this.self)")}
${pair("this.getDisplayName()", "Engine.Object.getDisplayName(this.self)")}
  }
}`;
    const componentSource = `export default class Part extends ActorComponent {
  override beginPlay() {
    this.setComponentRelativeLocation({ x: 0, y: 4, z: 0 });
${pair("this.getComponentRelativeLocation()", "Engine.Transform.getComponentRelativeLocation(this.self)")}
${pair("this.getComponentWorldLocation()", "Engine.Transform.getComponentWorldLocation(this.self)")}
    this.setVisibility(false);
${pair("this.isVisible()", "Engine.Component.isVisible(this.self)")}
  }
}`;
    const instanceSource = `export default class Match extends GameInstance {
  override init() {
${pair("this.getSceneLoadingProgress()", "Engine.GameInstance.getSceneLoadingProgress()")}
${pair("this.getDisplayName()", "Engine.Object.getDisplayName(this.self)")}
  }
}`;
    const { bundles, diagnostics } = await compile([
      { name: "Mover", parent: "Actor", source: actorSource },
      { name: "Part", parent: "ActorComponent", source: componentSource },
      { name: "Match", parent: "GameInstance", source: instanceSource },
    ]);
    expect(diagnostics).toEqual([]);
    const { runtime, logs, errors } = await session(bundles, {
      gameInstanceClass: "Match",
      playScene: { ...createDefaultScene(), actors: [createActor("holder", "Holder", { components: [{ id: "part", classId: "Part", properties: {} }] })] },
    });
    try {
      runtime.spawnScriptedActor({ classId: "Mover" });
      const rows = pairs(logs());
      expect(errors()).toEqual([]);
      expect(rows).toHaveLength(14);
      for (const [member, engine] of rows) expect(member).toBe(engine);
      // A few hand-checked values, so both sides agreeing on something wrong would still fail.
      expect(rows.map(([member]) => member)).toEqual(expect.arrayContaining([
        '["this.getActorLocation()",{"x":2,"y":2,"z":3}]',
        '["this.getActorRotation().yaw.toFixed(3)","30.000"]',
        '["this.isActorHiddenInGame()",true]',
        '["this.getComponentRelativeLocation()",{"x":0,"y":4,"z":0}]',
        '["this.isVisible()",false]',
      ]));
    } finally {
      runtime.stop();
    }
  });

  it("include an engine class's catalog variables, settable and read-only, as graphs Get and Set them", async () => {
    const { bundles, diagnostics } = await compile([{ name: "Switcher", parent: "SceneLayerActorSwitcher", source: `export default class Switcher extends SceneLayerActorSwitcher {
  override beginPlay() {
    this.initialIndex = 2;
    this.log(JSON.stringify([this.initialIndex, this.ctx.$getVariableFrom(this.self, "initialIndex")]));
    this.log(JSON.stringify([this.currentIndex, this.ctx.$getVariableFrom(this.self, "currentIndex")]));
    try { this.currentIndex = 5; } catch (error) { this.log(String(error)); }
  }
}` }]);
    expect(diagnostics).toEqual([]);
    const scene = { ...createDefaultScene() };
    scene.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
    const { runtime, logs, errors } = await session(bundles, {
      playScene: scene,
      sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors: [createActor("switcher", "Switcher", { classId: "Switcher" })] } },
    });
    try {
      runtime.tick();
      expect(errors()).toEqual([]);
      const [settable, readOnly, refused] = logs();
      expect(settable).toBe("[2,2]");
      const [member, graph] = JSON.parse(readOnly!) as unknown[];
      expect(member).toEqual(graph);
      expect(refused).toBe("TypeError: currentIndex is read-only.");
    } finally {
      runtime.stop();
    }
  });

  it("give a Code class of a default actor its component's members, forwarded to the component", async () => {
    const { bundles, diagnostics } = await compile([{ name: "Label", parent: "Text3DActor", source: `export default class Label extends Text3DActor {
  override beginPlay() {
    this.setText("Hi");
    this.log(this.text);
  }
}` }]);
    expect(diagnostics).toEqual([]);
    const playScene = { ...createDefaultScene(), actors: [createActor("label", "Label", { classId: "Label", components: [createText3DComponent("label-text")] })] };
    const { runtime, logs, errors } = await session(bundles, { playScene });
    try {
      runtime.tick();
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(["Hi"]);
      expect(runtime.getWorld().findActor("label")?.components[0]?.getVariable("text")).toBe("Hi");
    } finally {
      runtime.stop();
    }
  });

  it("include only the members the project's Code names, on the shared base, so another class's object has them too", async () => {
    const { bundles, diagnostics } = await compile([
      { name: "Target", parent: "Actor", source: `export default class Target extends Actor {
  override beginPlay() { (globalThis.__targets ??= []).push(this); }
}` },
      { name: "Asker", parent: "Actor", source: `export default class Asker extends Actor {
  override beginPlay() {
    const target = globalThis.__targets[0];
    target.setActorLocation({ x: 7, y: 0, z: 0 });
    this.log(target.getActorLocation().x);
  }
}` },
    ]);
    expect(diagnostics).toEqual([]);
    const target = bundles.find((bundle) => bundle.classId === "Target")!.source;
    const asker = bundles.find((bundle) => bundle.classId === "Asker")!.source;
    // Target names no member, so its module carries none; Asker's carries only those it names.
    expect(target).not.toContain("__hapticCodeMembers");
    expect(asker).toContain('"getActorLocation"');
    expect(asker).toContain('"setActorLocation"');
    expect(asker).not.toContain('"getActorRotation"');
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Target" });
      runtime.spawnScriptedActor({ classId: "Asker" });
      expect(logs()).toEqual(["7"]);
    } finally {
      runtime.stop();
      delete (globalThis as { __targets?: unknown }).__targets;
    }
  });

  it("include every member of the base, with a warning, when the class reads this[…]", async () => {
    const { bundles, diagnostics } = await compile([{ name: "Dynamic", parent: "Actor", source: `export default class Dynamic extends Actor {
  override beginPlay() {
    const name = "getActorLocation";
    this.log(this[name]().x, typeof this["teleport"]);
  }
}` }]);
    expect(diagnostics.map((entry) => [entry.severity, entry.code, entry.bodyLine, entry.message])).toEqual([
      ["warning", "code.engine_member_value", 4, "Line 4: Using this[…] includes every engine member of Actor in this class's compiled code."],
    ]);
    const source = bundles[0]!.source;
    for (const member of codeApiMembersOf("Actor")) expect(source).toContain(JSON.stringify(member.name));
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Dynamic" });
      expect(logs()).toEqual(["0 function"]);
    } finally {
      runtime.stop();
    }
  });

  it("leave a class that names no member as it was, let the class's own member win, and refuse a field that hides one", async () => {
    const plain = await compile([{ name: "Plain", parent: "Actor", source: "export default class Plain extends Actor {\n  override beginPlay() { this.log(1); }\n}" }]);
    expect(plain.bundles[0]!.source.split("\n")[0]).toBe("export function __define(Actor) {");
    // A field cannot replace an engine member, marked override or not: the class does not compile.
    const hidden = await compile([{ name: "Hides", parent: "Actor", source: `export default class Hides extends Actor {
  override getActorName = "mine";
}` }]);
    expect(hidden.bundles).toEqual([]);
    expect(hidden.diagnostics.map((entry) => [entry.severity, entry.code, entry.bodyLine, entry.message])).toEqual([
      ["error", "code.member_hidden", 2, "Line 2: getActorName hides Actor's getActorName; a field cannot replace it, so rename it."],
    ]);
    const { bundles, diagnostics } = await compile([{ name: "Own", parent: "Actor", source: `export default class Own extends Actor {
  override getActorLocation() { return "own"; }
  override beginPlay() { this.log(this.getActorLocation(), this.getActorScale().x); }
}` }]);
    expect(diagnostics).toEqual([]);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Own" });
      expect(logs()).toEqual(["own 1"]);
    } finally {
      runtime.stop();
    }
  });

  it("work after an await, inside a Global Event handler, and throw outside a call as in a constructor", async () => {
    const REF = "assets/Ping.globalevent.hasset#ge-ping";
    const { bundles, diagnostics } = await compile([{ name: "Waiter", parent: "Actor", source: `export default class Waiter extends Actor {
  constructor() {
    super();
    try { this.getActorLocation(); } catch (error) { globalThis.__memberError = String(error); }
  }
  override async beginPlay() {
    Engine.GlobalEvents.bind("${REF}", () => this.log("handler", this.getActorLocation().x));
    await this.tweenActorLocation({ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: 0 }, 0.02);
    this.log("after", this.getActorLocation().x);
    Engine.GlobalEvents.call("${REF}", {});
  }
}` }], { globalEvents: [{ guid: "ge-ping", name: "Ping", fields: [] }] });
    expect(diagnostics).toEqual([]);
    const { runtime, logs, errors } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Waiter" });
      await ticks(runtime, 5);
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(["after 4", "handler 4"]);
      expect((globalThis as { __memberError?: string }).__memberError).toBe(`Error: ${CODE_API_OUTSIDE_CALL}`);
    } finally {
      runtime.stop();
      delete (globalThis as { __memberError?: string }).__memberError;
    }
  });

  it("let an override call super for the engine's own, as the stub override completion writes", async () => {
    const { bundles, diagnostics } = await compile([{ name: "Shifted", parent: "Actor", source: `export default class Shifted extends Actor {
  override getActorLocation(): { x: number; y: number; z: number } {
    const at = super.getActorLocation();
    return { x: at.x + 100, y: at.y, z: at.z };
  }
  override async tweenActorLocation(a?: unknown, b?: unknown, duration?: number): Promise<void> {
    this.log("tween", duration);
    await super.tweenActorLocation(a, b, duration);
  }
  override async beginPlay() {
    this.setActorLocation({ x: 1, y: 2, z: 3 });
    this.log(JSON.stringify(this.getActorLocation()), JSON.stringify(Engine.Transform.getActorLocation(this.self)));
    await this.tweenActorLocation({ x: 1, y: 2, z: 3 }, { x: 5, y: 2, z: 3 }, 0.02);
    this.log("moved", Engine.Transform.getActorLocation(this.self).x);
  }
}` }]);
    // super.getActorLocation() is a parent's member, so no "Actor has no Get Actor Location".
    expect(diagnostics).toEqual([]);
    const { runtime, logs, errors } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Shifted" });
      await ticks(runtime, 5);
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(['{"x":101,"y":2,"z":3} {"x":1,"y":2,"z":3}', "tween 0.02", "moved 5"]);
    } finally {
      runtime.stop();
    }
  });

  it("take a rotator missing axes, as plain JavaScript can pass one: those axes are 0, never NaN", async () => {
    const { bundles, diagnostics } = await compile([{ name: "Turner", parent: "Actor", source: `export default class Turner extends Actor {
  override beginPlay() {
    this.addActorLocalRotation({ yaw: 30 });
    this.ctx.addActorLocalRotation(this.self, { yaw: 15 });
    const turned = this.getActorRotation();
    this.log(turned.pitch, turned.yaw.toFixed(6), turned.roll);
  }
}` }]);
    expect(diagnostics).toEqual([]);
    const { runtime, logs, errors } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Turner" });
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(["0 45.000000 0"]);
    } finally {
      runtime.stop();
    }
  });

  it("put the Scene Layer element's members on its classes only: not on a Game Instance or a world Actor", async () => {
    const probe = "typeof this.setRenderTransformTranslation, typeof this.getLayoutSlot, typeof this.tweenRenderTransformScale, typeof this.getPostProcessEntry, typeof this.getDisplayName";
    const { bundles, diagnostics } = await compile([
      { name: "Badge", parent: "SceneLayerActor", source: `export default class Badge extends SceneLayerActor {
  override beginPlay() {
    this.setRenderTransformTranslation({ x: 3, y: 4 });
    this.log("badge", ${probe}, JSON.stringify(this.getRenderTransform().translation), JSON.stringify(Engine.SceneLayer.getRenderTransform(this.self).translation));
  }
}` },
      { name: "Match", parent: "GameInstance", source: `export default class Match extends GameInstance {
  override init() {
    this.log("instance", ${probe});
  }
}` },
      { name: "Walker", parent: "Actor", source: `export default class Walker extends Actor {
  override beginPlay() {
    this.log("actor", ${probe});
  }
}` },
    ]);
    expect(diagnostics).toEqual([]);
    const scene = { ...createDefaultScene() };
    scene.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
    const { runtime, logs, errors } = await session(bundles, {
      gameInstanceClass: "Match",
      playScene: scene,
      sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors: [createActor("badge", "Badge", { classId: "Badge" })] } },
    });
    try {
      runtime.spawnScriptedActor({ classId: "Walker" });
      runtime.tick();
      expect(errors()).toEqual([]);
      expect([...logs()].sort()).toEqual([
        "actor undefined undefined undefined undefined function",
        'badge function function function undefined function {"x":3,"y":4} {"x":3,"y":4}',
        "instance undefined undefined undefined undefined function",
      ]);
    } finally {
      runtime.stop();
    }
  });

  it("are the Engine functions' own code, so stripping and trust follow them, and no member is Development Only or trust-gated today", async () => {
    // Members call the module's node function constants, the same ones `Engine.*` uses, so a Development Only one would be
    // its stripped form in a release export and a trust-gated one would be recorded. No such node takes an object today.
    expect(codeApiMembers().all.filter((member) => member.fn?.strippedSource !== undefined || member.fn?.trust)).toEqual([]);
    const { bundles } = await compile([{ name: "Linker", parent: "Actor", source: `export default class Linker extends Actor {
  override beginPlay() { this.setActorHiddenInGame(true); Engine.System.openUrl("https://example.com"); }
}` }]);
    const source = bundles[0]!.source;
    // One constant for Set Actor Hidden in Game, which the member calls.
    expect(source.match(/\/\* Engine\.Actor\.setActorHiddenInGame \*\//g)).toHaveLength(1);
    expect(source).toMatch(/install\(\[[^\]]*"Actor"[^\]]*\], "setActorHiddenInGame", \{ value: function \(a0\) \{ return __hapticFn\d+\(scope\.ctx\(\), this\.self, a0\); \}/);
    expect(trustGateFindings(bundles, () => "Linker").map((finding) => finding.kind)).toEqual(["code", "openUrl"]);
  });
});

describe("the engine member table", () => {
  it("lists every name a member could not take, so a new collision is a decision", () => {
    expect(uncommittedMemberCollisions()).toEqual({ added: [], removed: [] });
    expect(Object.keys(CODE_API_MEMBER_COLLISIONS)).toEqual([...codeApiMembers().collisions.keys()].sort());
  });

  it("gives each base its own target's members and none to bases without an object", () => {
    const names = (base: string) => codeApiMembersOf(base).map((member) => member.name);
    expect(names("Actor")).toEqual(expect.arrayContaining(["getActorLocation", "setActorLocation", "destroyActor", "teleport", "getDisplayName"]));
    expect(names("Actor")).not.toContain("getComponentRelativeLocation");
    expect(names("ActorComponent")).toEqual(expect.arrayContaining(["getComponentRelativeLocation", "setVisibility", "getDisplayName"]));
    expect(names("ActorComponent")).not.toContain("getActorLocation");
    expect(names("SceneLayerActorSwitcher")).toEqual(expect.arrayContaining(["initialIndex", "currentIndex", "switchSceneLayerActor", "getActorLocation"]));
    // Render Transform, layout and their tweens act on Scene Layer elements, though their target pin takes any Object.
    for (const name of ["setRenderTransformTranslation", "getLayoutSlot", "setSizeLimits", "tweenRenderTransformScale"]) {
      expect(names("SceneLayerActor")).toContain(name);
      expect(names("SceneLayerActorSwitcher")).toContain(name);
      expect(names("ActorComponent")).toContain(name);
      for (const base of ["GameInstance", "Actor", "Object", "BTTask", "CustomEasingCurve"]) expect(names(base), base).not.toContain(name);
    }
    // A Scene's or Scene Layer's post-processing: no Code class is one. Every object answers Get Display Name.
    for (const base of ENGINE_BASE_CLASSES) expect(names(base)).not.toContain("getPostProcessEntry");
    expect(names("GameInstance")).toContain("getDisplayName");
    expect(names("FunctionLibrary")).toEqual([]);
    expect(names("DebugCommand")).toEqual([]);
  });
});

describe("this. completion", () => {
  it("lists the base's engine members after the class's own and the base API, with signature and description", async () => {
    const state = EditorState.create({ doc: "this.getActorL" });
    const source = codeCompletionSource(null, { members: [], ancestors: [], engineBase: "Actor" });
    const result = await source(new CompletionContext(state, state.doc.length, false));
    const location = result?.options.find((option) => option.label === "getActorLocation");
    expect(location).toMatchObject({ type: "method", detail: "() => Vector3" });
    const setLocation = (await source(new CompletionContext(EditorState.create({ doc: "this.setActorL" }), 14, false)))
      ?.options.find((option) => option.label === "setActorLocation");
    expect(setLocation?.detail).toBe("(location: Vector3, teleport?: Bool) => void");
    expect(typeof location?.info).toBe("function");
    // After the class's own members (boost 10) and the base API.
    expect(location?.boost).toBe(-1);
    expect(result?.options.some((option) => option.label === "self")).toBe(true);
    const component = await codeCompletionSource(null, { members: [], ancestors: [], engineBase: "ActorComponent" })(new CompletionContext(EditorState.create({ doc: "this." }), 5, false));
    expect(component?.options.some((option) => option.label === "getActorLocation")).toBe(false);
    expect(component?.options.some((option) => option.label === "getComponentRelativeLocation")).toBe(true);
    const instance = await codeCompletionSource(null, { members: [], ancestors: [], engineBase: "GameInstance" })(new CompletionContext(EditorState.create({ doc: "this." }), 5, false));
    expect(instance?.options.some((option) => option.label === "getDisplayName")).toBe(true);
    expect(instance?.options.some((option) => option.label === "setRenderTransformTranslation")).toBe(false);
  });

  it("puts the caret inside the parentheses only when the member takes arguments besides its object", async () => {
    const accept = async (label: string) => {
      let state = EditorState.create({ doc: "this." });
      const result = await codeCompletionSource(null, { members: [], ancestors: [], engineBase: "Actor" })(new CompletionContext(state, 5, false));
      const option = result!.options.find((entry) => entry.label === label)!;
      const view = { get state() { return state; }, dispatch: (spec: Parameters<typeof state.update>[0]) => { state = state.update(spec).state; } };
      (option.apply as (view: unknown, completion: unknown, from: number, to: number) => void)(view, option, result!.from, 5);
      const caret = state.selection.main.head;
      return `${state.doc.sliceString(0, caret)}|${state.doc.sliceString(caret)}`;
    };
    expect(await accept("getActorLocation")).toBe("this.getActorLocation()|");
    expect(await accept("setActorLocation")).toBe("this.setActorLocation(|)");
  });
});
