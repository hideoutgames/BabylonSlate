import { describe, expect, it } from "vitest";
import { CompletionContext } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";
import { codeBaseMembersFor } from "@haptic/object-model";
import { codeCompletionSource } from "./code-completions";
import { codeConstructorInsertion, codeOverrideInsertion, type CodeParentMembers } from "./code-override-completions";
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

const ACTOR: CodeParentMembers = { members: codeBaseMembersFor("Actor").members, ancestorMethods: [] };
const EASING: CodeParentMembers = { members: codeBaseMembersFor("CustomEasingCurve").members, ancestorMethods: [] };

describe("override completion", () => {
  it("offers at member position the parent's members the class does not define, with their signatures", async () => {
    const { result } = await complete(`export default class Made extends Actor {
  beginPlay() {}
  ti|
}`, ACTOR);
    expect(result?.options.map((option) => [option.label, option.detail])).toEqual([
      ["constructor", "()"],
      ["tick", "(deltaSeconds: number)"],
      ["physicsTick", "(deltaSeconds: number)"],
      ["destroyed", "()"],
    ]);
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
      ancestorMethods: [{ name: "open", params: [{ name: "by", annotation: "number", optional: false }], returnAnnotation: "string" }],
    };
    const atMember = await complete(`export default class Made extends Door {
  beginPlay() {}
  tick() {}
  destroyed() {}
  |
}`, parents, true);
    expect(atMember.result?.options.map((option) => [option.label, option.detail])).toEqual([
      ["constructor", "()"], ["physicsTick", "(deltaSeconds: number)"], ["open", "(by: number): string"],
    ]);
    const afterSuper = await complete(`export default class Made extends Door {
  beginPlay() {
    super.|
  }
}`, parents);
    expect(afterSuper.result?.from).toBe(afterSuper.state.doc.toString().indexOf("super.") + "super.".length);
    expect(afterSuper.result?.options.map((option) => option.label)).toEqual(["beginPlay", "tick", "physicsTick", "destroyed", "open"]);
  });

  it("completes after a typed override without writing it twice, and marks a Code ancestor's method override", async () => {
    const parents: CodeParentMembers = {
      members: codeBaseMembersFor("Actor").members,
      ancestorMethods: [{ name: "open", params: [{ name: "by", annotation: "number", optional: false }], returnAnnotation: "string" }],
    };
    const text = `export default class Made extends Door {
  override op|
}`;
    const { state, result } = await complete(text, parents);
    // The constructor never takes override, so it is not offered after one.
    expect(result?.options.map((option) => option.label)).toEqual(["beginPlay", "tick", "physicsTick", "destroyed", "open"]);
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
    // Only the names an expression reads there (Engine, Math), never the parents' members.
    expect(inBody.result?.options.map((option) => option.label)).toEqual(["Engine", "Math"]);
    const outside = await complete(`ti|
export default class Made extends Actor {
}`, ACTOR);
    expect(outside.result?.options.map((option) => option.label)).toEqual(["Engine", "Math"]);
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
