import { describe, expect, it } from "vitest";
import { CompletionContext } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";
import { CODE_ENGINE_CLASSES, codeBaseMembersFor } from "@haptic/object-model";
import { codeNodeApi, codeNodeApiReady } from "./code-api";
import { codeCompletionSource } from "./code-completions";
import { codeConstructorInsertion, codeDebugCommandInsertion, codeOverrideInsertion, type CodeParentMembers } from "./code-override-completions";
import { loadCodeTools } from "./code-tools";

const CARET = "|";

/** The Code tab's completions at the caret of `text`, as the editor asks for them (typing, or Complete when `explicit`). */
async function complete(text: string, parents: CodeParentMembers, explicit = false) {
  const pos = text.indexOf(CARET);
  const doc = text.replace(CARET, "");
  const state = EditorState.create({ doc, extensions: [javascript({ typescript: true })] });
  const tools = await loadCodeTools();
  const result = await codeCompletionSource(tools.analyze(doc, "Actor"), parents)(new CompletionContext(state, pos, explicit));
  return { state, result };
}

const ACTOR: CodeParentMembers = { members: codeBaseMembersFor("Actor").members, ancestors: [] };
/** A streamed Scene's kept state, an Actor's passage through a Portal and save migration, then its component event methods in the engine catalog's order: offered after its lifecycle. */
const COMPONENT_EVENTS = [
  "stateRestored", "navigationGenerationFinished", "portalTraveled", "saveMigration", "uiValueChanged", "focusEnter", "focusLeave", "focusActivate", "uiRangeChanged", "uiCheckedChanged", "uiTextChanged", "uiTextSubmitted",
  "uiSelectionChanged", "textChanged", "letterShown", "appearFinished", "disappearFinished", "portalActorTraveled", "audioFinished", "particlesFinished", "hit",
  "beginOverlap", "endOverlap", "movementStarted", "movementStopped", "movementJumped", "movementLeftGround", "movementLanded", "mouseEnter",
  "mouseLeave", "click", "pressStart", "pressEnd",
];
const COMMAND: CodeParentMembers = { members: codeBaseMembersFor("DebugCommand").members, ancestors: [] };
const EASING: CodeParentMembers = { members: codeBaseMembersFor("CustomEasingCurve").members, ancestors: [] };

describe("override completion", () => {
  it("offers at member position the parent's members the class does not define, with their signatures", async () => {
    const { result } = await complete(`export default class Made extends Actor {
  beginPlay() {}
  ti|
}`, ACTOR);
    const options = result!.options.map((option) => [option.label, option.detail]);
    expect(options.slice(0, 4)).toEqual([
      ["constructor", "()"],
      ["tick", "(deltaSeconds: number)"],
      ["physicsTick", "(deltaSeconds: number)"],
      ["destroyed", "()"],
    ]);
    // Then the kept state, the passage, the save migration and every component event, the sending component last.
    expect(options.slice(4).map(([label]) => label)).toEqual(COMPONENT_EVENTS);
    expect(options).toContainEqual(["saveMigration", "(fromVersion: number)"]);
    expect(options).toContainEqual(["beginOverlap", "(instigator: Actor, component: ActorComponent)"]);
    expect(options).toContainEqual(["hit", "(hitResult: HitResult, otherActor: Actor, location: Vector3, normal: Vector3, component: ActorComponent)"]);
    expect(options).toContainEqual(["click", "(component: ActorComponent | null)"]);
  });

  it("writes a component event's override with the sending component as its last parameter", async () => {
    const text = `export default class Made extends Actor {
  |
}`;
    const { state, result } = await complete(text, ACTOR, true);
    const member = ACTOR.members.find((entry) => entry.name === "beginOverlap")!;
    expect(result!.options.map((option) => option.label)).toContain("beginOverlap");
    expect(state.update(codeOverrideInsertion(state, result!.from, text.indexOf(CARET), member)).state.doc.toString()).toBe(`export default class Made extends Actor {
  override beginOverlap(instigator: Actor, component: ActorComponent) {
    super.beginOverlap(instigator, component);
  }
}`);
  });

  it("inserts the whole method marked override, indented as the line, with the caret on its body's first line", async () => {
    const text = `export default class Made extends CustomEasingCurve {
    ev|
}`;
    const { state, result } = await complete(text, EASING);
    const option = result!.options.find((entry) => entry.label === "evaluate")!;
    expect(option.detail).toBe("(alpha: number): number");
    expect(option.info).toBe("The curve's Value at Alpha 0 to 1. Sampled once when scripts load.");
    // Accepting replaces what was typed of the name, up to the caret.
    const next = state.update(codeOverrideInsertion(state, result!.from, text.indexOf(CARET), EASING.members[0]!)).state;
    const caret = next.selection.main.head;
    expect(next.doc.toString().slice(0, caret) + CARET + next.doc.toString().slice(caret)).toBe(`export default class Made extends CustomEasingCurve {
    override evaluate(alpha: number): number {
      return super.evaluate(alpha);|
    }
}`);
  });

  it("offers a Code ancestor's public methods, and the parents' methods after super. inside a method", async () => {
    const parents: CodeParentMembers = {
      members: codeBaseMembersFor("Actor").members,
      ancestors: [{ className: "Door", fields: [], methods: [{ name: "open", params: [{ name: "by", annotation: "number", optional: false }], returnAnnotation: "string" }] }],
    };
    const atMember = await complete(`export default class Made extends Door {
  beginPlay() {}
  tick() {}
  destroyed() {}
  |
}`, parents, true);
    const atMemberOptions = atMember.result!.options.map((option) => [option.label, option.detail]);
    expect([...atMemberOptions.slice(0, 2), atMemberOptions.at(-1)]).toEqual([
      ["constructor", "()"], ["physicsTick", "(deltaSeconds: number)"], ["open", "(by: number): string"],
    ]);
    expect(atMemberOptions.slice(2, -1).map(([label]) => label)).toEqual(COMPONENT_EVENTS);
    const afterSuper = await complete(`export default class Made extends Door {
  beginPlay() {
    super.|
  }
}`, parents);
    expect(afterSuper.result?.from).toBe(afterSuper.state.doc.toString().indexOf("super.") + "super.".length);
    expect(afterSuper.result?.options.map((option) => option.label)).toEqual(["beginPlay", "tick", "physicsTick", "destroyed", ...COMPONENT_EVENTS, "open"]);
    // The whole Code chain, nearest first: a grandparent's method is reachable through super too.
    const chain: CodeParentMembers = { ...parents, ancestors: [...parents.ancestors, { className: "Gate", fields: [], methods: [{ name: "lock", params: [], returnAnnotation: "" }] }] };
    const afterSuperChain = await complete(`export default class Made extends Door {
  beginPlay() {
    super.|
  }
}`, chain);
    expect(afterSuperChain.result?.options.map((option) => option.label)).toEqual(["beginPlay", "tick", "physicsTick", "destroyed", ...COMPONENT_EVENTS, "open", "lock"]);
  });

  it("completes after a typed override without writing it twice, and marks a Code ancestor's method override", async () => {
    const parents: CodeParentMembers = {
      members: codeBaseMembersFor("Actor").members,
      ancestors: [{ className: "Door", fields: [], methods: [{ name: "open", params: [{ name: "by", annotation: "number", optional: false }], returnAnnotation: "string" }] }],
    };
    const text = `export default class Made extends Door {
  override op|
}`;
    const { state, result } = await complete(text, parents);
    // The constructor never takes override, so it is not offered after one.
    expect(result?.options.map((option) => option.label)).toEqual(["beginPlay", "tick", "physicsTick", "destroyed", ...COMPONENT_EVENTS, "open"]);
    const open = result!.options.find((option) => option.label === "open")!;
    const next = state.update(codeOverrideInsertion(state, result!.from, text.indexOf(CARET), { name: "open", params: [{ name: "by", type: "number", source: { kind: "arg", key: "by" } }], returns: "string" })).state;
    expect(open.detail).toBe("(by: number): string");
    expect(next.doc.toString()).toBe(`export default class Made extends Door {
  override open(by: number): string {
    return super.open(by);
  }
}`);
    const fresh = EditorState.create({ doc: "class A {\n  \n}", extensions: [javascript({ typescript: true })] });
    expect(fresh.update(codeOverrideInsertion(fresh, 12, 12, parents.members[0]!)).state.doc.toString()).toBe("class A {\n  override beginPlay() {\n    super.beginPlay();\n  }\n}");
  });

  it("is not offered inside a method body or outside the class", async () => {
    const inBody = await complete(`export default class Made extends Actor {
  beginPlay() {
    ti|
  }
}`, ACTOR);
    // Only the names an expression reads there (Engine, Math and the engine classes), never the parents' members.
    const names = ["Engine", "Math", ...CODE_ENGINE_CLASSES.keys()];
    expect(inBody.result?.options.map((option) => option.label)).toEqual(names);
    const outside = await complete(`ti|
export default class Made extends Actor {
}`, ACTOR);
    expect(outside.result?.options.map((option) => option.label)).toEqual(names);
  });

  it("keeps this. and this.ctx. completions", async () => {
    const own = await complete(`export default class Made extends Actor {
  speed = 2;
  beginPlay() {
    this.sp|
  }
}`, ACTOR);
    expect(own.result?.options.map((option) => option.label)).toEqual(expect.arrayContaining(["speed", "beginPlay", "self", "ctx", "log"]));
    const ctx = await complete(`export default class Made extends Actor {
  beginPlay() {
    this.ctx.del|
  }
}`, ACTOR);
    expect(ctx.result?.options.map((option) => option.label)).toContain("delay");
  });

  it("offers a Debug Command its debugCommand, alone after static, until the class declares one", async () => {
    const labels = async (text: string, parents = COMMAND) => (await complete(text, parents, true)).result?.options.map((option) => option.label);
    const body = (line: string) => `export default class Cmd extends DebugCommand {\n  constructor() { super(); }\n  ${line}\n}`;
    expect(await labels(body("|"))).toEqual(["run", "debugCommand"]);
    expect(await labels(body("static |"))).toEqual(["debugCommand"]);
    expect(await labels(body("static override deb|"))).toEqual(["debugCommand"]);
    expect(await labels(body("static |"), ACTOR)).toBeUndefined();
    expect(await labels(`export default class Cmd extends DebugCommand {\n  static override debugCommand = {};\n  |\n}`)).not.toContain("debugCommand");
    // Accepting writes what is not typed of `static override `, the caret in the name's quotes.
    for (const [typed, line] of [["", "|"], ["static ", "static |"], ["static override ", "static override |"]] as const) {
      const text = body(line);
      const state = EditorState.create({ doc: text.replace(CARET, ""), extensions: [javascript({ typescript: true })] });
      const at = text.indexOf(CARET);
      const next = state.update(codeDebugCommandInsertion(state, at, at)).state;
      const caret = next.selection.main.head;
      expect(next.doc.toString().slice(0, caret) + CARET + next.doc.toString().slice(caret)).toBe(
        body(`${typed}${typed ? "" : "static override "}${typed === "static " ? "override " : ""}debugCommand: DebugCommandInfo = { name: "|", description: "", category: "game" };`));
    }
  });

  it("offers the constructor only to a class without one, writing tickEnabled only where the base ticks", async () => {
    const text = `export default class Made extends Actor {
  con|
}`;
    const { state, result } = await complete(text, ACTOR);
    expect(result?.options[0]?.label).toBe("constructor");
    const next = state.update(codeConstructorInsertion(state, result!.from, text.indexOf(CARET), true)).state;
    expect(next.doc.toString()).toBe(`export default class Made extends Actor {
  constructor() {
    super();
    this.tickEnabled = true;
  }
}`);
    const easing = EditorState.create({ doc: "class A {\n  \n}" });
    expect(easing.update(codeConstructorInsertion(easing, 12, 12, false)).state.doc.toString()).toBe("class A {\n  constructor() {\n    super();\n  }\n}");
    const present = await complete(`export default class Made extends Actor {
  constructor() { super(); }
  |
}`, ACTOR, true);
    expect(present.result?.options.map((option) => option.label)).not.toContain("constructor");
  });

  it("offers tickEnabled and tickInterval after this. only on a base that ticks", async () => {
    const text = (parent: string) => `export default class Made extends ${parent} {
  constructor() {
    super();
    this.ti|
  }
}`;
    expect((await complete(text("Actor"), ACTOR)).result?.options.map((option) => option.label)).toEqual(expect.arrayContaining(["tickEnabled", "tickInterval"]));
    expect((await complete(text("CustomEasingCurve"), EASING)).result?.options.map((option) => option.label)).not.toContain("tickEnabled");
  });
});

describe("override completion of engine members", () => {
  const ACTOR_MEMBERS: CodeParentMembers = { ...ACTOR, engineBase: "Actor" };

  /** The text after accepting option `label` at the caret of `text`, the caret marked. */
  async function accept(text: string, label: string, parents = ACTOR_MEMBERS): Promise<string> {
    // Asked for on an empty line, as the completion key does.
    const { state, result } = await complete(text, parents, true);
    const option = result!.options.find((entry) => entry.label === label)!;
    let next = state;
    const view = { get state() { return next; }, dispatch: (spec: Parameters<typeof state.update>[0]) => { next = next.update(spec).state; } };
    (option.apply as (view: unknown, completion: unknown, from: number, to: number) => void)(view, option, result!.from, text.indexOf(CARET));
    const caret = next.selection.main.head;
    return next.doc.toString().slice(0, caret) + CARET + next.doc.toString().slice(caret);
  }

  // Runs first in this file's fresh module state: nothing here has built the node API yet.
  it("offers only the parents' members while the node API is not built, without building it", async () => {
    expect(codeNodeApiReady()).toBe(false);
    const { result } = await complete(`export default class Made extends Actor {
  getA|
}`, ACTOR_MEMBERS);
    expect(result?.options.map((option) => option.label)).toEqual(["constructor", "beginPlay", "tick", "physicsTick", "destroyed", ...COMPONENT_EVENTS]);
    expect(codeNodeApiReady()).toBe(false);
  });

  it("writes an engine member's override as haptic.d.ts declares it, calling super and returning its result", async () => {
    codeNodeApi();
    const text = `export default class Made extends Actor {
  |
}`;
    expect(await accept(text, "getActorLocation")).toBe(`export default class Made extends Actor {
  override getActorLocation(): HapticVector3 {
    return super.getActorLocation();|
  }
}`);
    expect(await accept(text, "getDistanceTo")).toBe(`export default class Made extends Actor {
  override getDistanceTo(otherActor: any): number {
    return super.getDistanceTo(otherActor);|
  }
}`);
    // void: the body only calls super.
    expect(await accept(text, "setActorLocation")).toBe(`export default class Made extends Actor {
  override setActorLocation(location: HapticVector3, teleport?: boolean): void {
    super.setActorLocation(location, teleport);|
  }
}`);
    // Parameters with a default (an unwired pin's value) may be left out, as in the engine's declaration.
    expect(await accept(text, "teleport")).toBe(`export default class Made extends Actor {
  override teleport(destLocation?: HapticVector3, destRotation?: HapticRotator, resetVelocity?: boolean): void {
    super.teleport(destLocation, destRotation, resetVelocity);|
  }
}`);
    // A function that waits is async, awaiting the engine's.
    expect(await accept(text, "tweenActorLocation")).toBe(`export default class Made extends Actor {
  override async tweenActorLocation(a?: HapticVector3, b?: HapticVector3, duration?: number, curve?: any, space?: any): Promise<void> {
    await super.tweenActorLocation(a, b, duration, curve, space);|
  }
}`);
  });

  it("lists them after the parents' events and methods, marked as the engine's, and not what the class declares", async () => {
    codeNodeApi();
    const parents: CodeParentMembers = {
      ...ACTOR_MEMBERS,
      ancestors: [{ className: "Door", fields: [], methods: [{ name: "getActorName", params: [], returnAnnotation: "string" }] }],
    };
    const { result } = await complete(`export default class Made extends Door {
  override beginPlay() {}
  override getActorLocation() { return super.getActorLocation(); }
  setActorScale = 2;
  |
}`, parents, true);
    const labels = result!.options.map((option) => option.label);
    expect(labels.slice(0, 5 + COMPONENT_EVENTS.length)).toEqual(["constructor", "tick", "physicsTick", "destroyed", ...COMPONENT_EVENTS, "getActorName"]);
    const location = labels.indexOf("setActorLocation");
    expect(location).toBeGreaterThan(4 + COMPONENT_EVENTS.length);
    const option = result!.options[location]!;
    expect(option).toMatchObject({ detail: "Engine Member (location: Vector3, teleport?: Bool) => void", type: "method" });
    expect(String(option.info)).not.toBe("");
    // Ranked below the events (boost 20), above nothing the class's own words would offer.
    expect(option.boost).toBeLessThan(result!.options.find((entry) => entry.label === "tick")!.boost!);
    // Declared by the class (a method, a field), or the Code ancestor's (offered as that, once): not again.
    expect(labels).not.toContain("beginPlay");
    expect(labels).not.toContain("getActorLocation");
    expect(labels).not.toContain("setActorScale");
    expect(labels.filter((label) => label === "getActorName")).toHaveLength(1);
    // Engine variables are not offered: a field of that name would hide the engine's (code.member_hidden).
    const switcher = await complete(`export default class Made extends SceneLayerActorSwitcher {
  |
}`, { members: codeBaseMembersFor("SceneLayerActorSwitcher").members, ancestors: [], engineBase: "SceneLayerActorSwitcher" }, true);
    const switcherLabels = switcher.result!.options.map((option) => option.label);
    expect(switcherLabels).toContain("switchSceneLayerActor");
    expect(switcherLabels).not.toContain("initialIndex");
    expect(switcherLabels).not.toContain("currentIndex");
  });

  it("offers a Game Instance none of the Scene Layer element's members", async () => {
    codeNodeApi();
    const { result } = await complete(`export default class Made extends GameInstance {
  |
}`, { members: codeBaseMembersFor("GameInstance").members, ancestors: [], engineBase: "GameInstance" }, true);
    const labels = result!.options.map((option) => option.label);
    expect(labels).toContain("getDisplayName");
    expect(labels).not.toContain("setRenderTransformTranslation");
    expect(labels).not.toContain("getLayoutSlot");
  });
});
