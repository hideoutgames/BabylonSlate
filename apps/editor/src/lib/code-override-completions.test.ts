import { describe, expect, it } from "vitest";
import { CompletionContext } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";
import { codeBaseMembersFor } from "@haptic/object-model";
import { codeCompletionSource } from "./code-completions";
import { codeOverrideInsertion, type CodeParentMembers } from "./code-override-completions";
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
      ["tick", "(deltaSeconds: number)"],
      ["physicsTick", "(deltaSeconds: number)"],
      ["destroyed", "()"],
    ]);
  });

  it("inserts the whole method, indented as the line, with the caret on its body's first line", async () => {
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
    evaluate(alpha: number): number {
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
      ["physicsTick", "(deltaSeconds: number)"], ["open", "(by: number): string"],
    ]);
    const afterSuper = await complete(`export default class Made extends Door {
  beginPlay() {
    super.|
  }
}`, parents);
    expect(afterSuper.result?.from).toBe(afterSuper.state.doc.toString().indexOf("super.") + "super.".length);
    expect(afterSuper.result?.options.map((option) => option.label)).toEqual(["beginPlay", "tick", "physicsTick", "destroyed", "open"]);
  });

  it("is not offered inside a method body or outside the class", async () => {
    const inBody = await complete(`export default class Made extends Actor {
  beginPlay() {
    ti|
  }
}`, ACTOR);
    expect(inBody.result).toBeNull();
    const outside = await complete(`ti|
export default class Made extends Actor {
}`, ACTOR);
    expect(outside.result).toBeNull();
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
});
